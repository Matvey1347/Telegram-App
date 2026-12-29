import type { CrossPromotionPlan, CrossPromotionPlanKind, CrossPromotionTargetInput } from "@telegram-system/shared";
import type { TelegramChannel } from "@/lib/api";
import { channelLocalTime } from "@/lib/features/growth/telegram-ad-sales";
import { canonicalTelegramUsername } from "../../../crm/crm-client-field";
import type { useCrossPromotionDraftState } from "../../use-cross-promotion-draft-state";
import type { PostValue } from "@/components/features/telegram/post-choice/post-value";
import { withPublishers, type Exits } from "./exits";
import { answeredPost, postValue } from "./post-answer";
import { identifyRepeatedTargets } from "../../cross-promotion-plan-draft";
import { promotionPartner, type Partner } from "./partners";

type State = ReturnType<typeof useCrossPromotionDraftState>;

/** The wizard's answers written into the state of the existing promotion form, so both windows save the same thing. */
export function promotionForm(state: State, kind: CrossPromotionPlanKind) {
  const direct = kind === "DIRECT_MUTUAL";
  const exits: Exits = {
    publisherIds: state.publisherIds, date: state.date, time: state.time, post: state.post,
    publisherSettings: state.publisherSettings, additionalPublisherPosts: state.additionalPublisherPosts, main: state.mainPublication,
  };
  const setExits = (next: Exits) => {
    state.setPublisherIds(next.publisherIds);
    state.setDate(next.date);
    state.setPartnerDate(next.date);
    state.setTime(next.time);
    state.setPublisherSettings(next.publisherSettings);
    state.setPost(next.post);
    state.setAdditionalPublisherPosts(next.additionalPublisherPosts);
    state.setMainPublication(next.main);
  };
  const eachTarget = (change: (target: CrossPromotionTargetInput) => CrossPromotionTargetInput) => state.setTargets((current) => current.map(change));
  /** One own post for all advertised channels: promos no longer matter. */
  const chooseOwnPost = () => {
    state.setOutboundMode("CUSTOM");
    eachTarget(({ partnerPostLater: _later, ...target }) => ({ ...target, promoId: null }));
  };
  const ownPost = direct ? state.outboundPost : state.post;
  const setOwn = (value: PostValue) => {
    const { post, answer } = answeredPost(value);
    (direct ? state.setOutboundPost : state.setPost)(post);
    state.setOwnPostAnswer(answer);
  };
  const setPartner = (contact: string, username: string, advertiserId: string | null) => {
    state.setPartnerContact(contact);
    state.setPartnerTelegram(username);
    state.setPartnerAdvertiserId(advertiserId);
  };
  const pickPartner = (partner: Partner) => setPartner(partner.username || partner.name, partner.username, partner.advertiserId);
  return {
    direct,
    kind,
    exits,
    setExits,
    /** Formats the window picks by itself; see `applyDefault`. */
    fillDefaults: (next: Exits) => {
      state.applyDefault("publisherSettings", exits.publisherSettings, next.publisherSettings);
      state.applyDefault("additionalPublisherPosts", exits.additionalPublisherPosts, next.additionalPublisherPosts);
    },
    /** Nobody chose the time yet, so the wizard may suggest one. */
    timeOpen: state.timeOpen,
    closeTime: state.closeTime,
    dayOpen: state.dayOpen,
    closeDay: state.closeDay,
    contact: state.partnerContact,
    advertiserId: state.partnerAdvertiserId,
    username: state.partnerTelegram,
    targets: state.targets,
    setTargets: state.setTargets,
    usesOwnPost: state.outboundMode === "CUSTOM",
    ownPost,
    /** The own post with where it comes from. */
    own: postValue({ post: ownPost, answer: state.ownPostAnswer }),
    chooseOwnPost,
    setOwn,
    typePartner: (contact: string) => setPartner(contact, canonicalTelegramUsername(contact), null),
    pickPartner,
    setTargetIds: (ids: readonly string[]) => state.setTargets((current) => ids.map((telegramChannelId) =>
      current.find((target) => target.telegramChannelId === telegramChannelId)
        ?? { telegramChannelId, promoId: state.outboundMode === "CUSTOM" ? null : "", inviteLinkId: "" })),
    /** One more promo the partner publishes. Its post stays open until the person picks one: nothing is chosen for them. */
    addTarget: (telegramChannelId: string, clientId: string) => state.setTargets((current) =>
      [...current, { clientId, telegramChannelId, promoId: null, inviteLinkId: "" }]),
    removeTarget: (id: string) => state.setTargets((current) => current.filter((target) => (target.clientId ?? target.telegramChannelId) !== id)),
    chooseTargetPost: (id: string, post: NonNullable<CrossPromotionTargetInput["customPost"]>) => {
      state.setOutboundMode("PROMO");
      state.setTargets((current) => current.map(({ partnerPostLater, ...target }) => {
        const materialized = direct && state.outboundMode === "CUSTOM" ? { ...target, customPost: state.outboundPost, promoId: null } : target;
        return (target.clientId ?? target.telegramChannelId) === id
          ? { ...materialized, customPost: post, promoId: null }
          : { ...materialized, ...(partnerPostLater ? { partnerPostLater } : {}) };
      }));
    },
    /** Leaving the own post gives the other channels their default promo back ("" means not chosen yet). */
    choosePromo: (channelId: string, promoId: string | null) => {
      const wasOwn = state.outboundMode === "CUSTOM";
      state.setOutboundMode("PROMO");
      eachTarget(({ partnerPostLater, customPost, ...target }) => (target.clientId ?? target.telegramChannelId) === channelId
        ? { ...target, promoId, ...(direct && promoId === null ? { partnerPostLater: true as const } : {}) }
        : wasOwn && direct ? { ...target, promoId: null, customPost: state.outboundPost }
        : wasOwn ? { ...target, promoId: "" } : { ...target, ...(customPost ? { customPost } : {}), ...(partnerPostLater ? { partnerPostLater } : {}) });
    },
    /** Copies who, where, format and time; the day, the post and fresh links are chosen again. */
    repeat: (plan: CrossPromotionPlan, channels: readonly TelegramChannel[]) => {
      const partner = promotionPartner(plan);
      if (partner) pickPartner(partner);
      state.closeTime();
      const known = (id: string) => channels.some((channel) => channel.id === id);
      const placements = plan.publicationPost.publisherPublications?.[0]?.placements ?? plan.publicationPost.publisherPlacements ?? [];
      setExits(withPublishers({
        ...exits, additionalPublisherPosts: [], main: undefined, time: channelLocalTime(plan.scheduledAt, state.timezone),
        publisherSettings: { times: {}, formatIds: Object.fromEntries(placements.map((item) => [item.telegramChannelId, item.telegramAdProductId ?? ""])) },
      }, plan.publisherChannelIds.filter(known)));
      const custom = plan.publicationPost.partnerPostSource === "CUSTOM";
      state.setOutboundMode("PROMO");
      const repeated = plan.targets.filter((target) => known(target.telegramChannelId)).map((target) =>
        ({ telegramChannelId: target.telegramChannelId, promoId: custom ? "" : target.promoId || "", inviteLinkId: "" }));
      state.setTargets(identifyRepeatedTargets(direct ? repeated : [...new Map(repeated.map((target) => [target.telegramChannelId, target])).values()]));
    },
  };
}
export type PromotionForm = ReturnType<typeof promotionForm>;
