import type { UiText } from "@/i18n/ui-text";
import type {
  CrossPromotionPlanKind,
  CrossPromotionTargetInput,
  TelegramAdProduct,
  TelegramSystemBotPostDraft,
} from "@telegram-system/shared";
import type { CrossPromotionModalDraft, PostAnswer } from "./cross-promotion-plan-draft";
import type { CrossPromotionPlacementSettingsValue } from "./cross-promotion-placement-settings";

type CrossPromotionForm = Pick<
  CrossPromotionModalDraft,
  | "title"
  | "publisherIds"
  | "targets"
  | "post"
  | "additionalPublisherPosts"
  | "mainPublication"
  | "date"
  | "time"
  | "publisherSettings"
  | "outboundMode"
  | "outboundPost"
>;

export function hasCrossPromotionPostContent(post: TelegramSystemBotPostDraft) {
  return Boolean(
    post.text?.trim() || post.imageUrls?.length || post.mediaItems?.length,
  );
}

/** An empty post is a debt only after the person explicitly chose it. */
export const isExplicitLater = (item: { post: TelegramSystemBotPostDraft; answer?: PostAnswer }) =>
  item.answer?.source === "later" && item.answer.laterChosen === true && !hasCrossPromotionPostContent(item.post);

/** A promo picked in either window replaces the earlier deferral. */
export const isExplicitPartnerLater = (target: CrossPromotionTargetInput) =>
  target.partnerPostLater === true && !target.promoId && !target.customPost;

/** A deferred-only promotion needs at least one partner post with a link. */
export const hasReadyPartner = (
  targets: readonly CrossPromotionTargetInput[],
  mode: "PROMO" | "CUSTOM",
  outboundPost: TelegramSystemBotPostDraft,
) => targets.some((target) => Boolean(target.telegramChannelId && target.inviteLinkId && (
  target.customPost ? hasCrossPromotionPostContent(target.customPost)
    : mode === "CUSTOM" ? hasCrossPromotionPostContent(outboundPost) : target.promoId
)));

type SubmitArgs = {
  form: CrossPromotionForm;
  kind: CrossPromotionPlanKind;
  productsByChannelId: Readonly<
    Record<string, readonly Pick<TelegramAdProduct, "id">[]>
  >;
  desiredPlacements: ReadonlyArray<{
    placements: ReadonlyArray<{ scheduledAt: string }>;
  }>;
  publicationPost: TelegramSystemBotPostDraft | undefined | null;
  ownPosts: ReadonlyArray<TelegramSystemBotPostDraft | undefined | null>;
  allowPending?: boolean;
  allowDebtOnly?: boolean;
};

/** Names of the fields that block submitting, so the error can say what to fix. */
export function invalidCrossPromotionFields({
  form,
  kind,
  productsByChannelId,
  desiredPlacements,
  publicationPost,
  ownPosts,
  allowPending = false,
  allowDebtOnly = true,
}: SubmitArgs): string[] {
  const invalid: string[] = [];
  const pendingAllowed = allowPending && kind === "DIRECT_MUTUAL";
  const ready = hasCrossPromotionPostContent(form.post) || Boolean(form.additionalPublisherPosts?.some(({ post }) => hasCrossPromotionPostContent(post)));
  const canDefer = ready || allowDebtOnly && hasReadyPartner(form.targets, form.outboundMode, form.outboundPost);
  const later = (item: { post: TelegramSystemBotPostDraft; answer?: PostAnswer }) => pendingAllowed && canDefer && isExplicitLater(item);
  // "Own channels" has no format selector in the UI, so a format is never required there.
  const hasFormats = (ids: string[], settings: CrossPromotionPlacementSettingsValue) =>
    kind === "OWN_CHANNELS" ||
    ids.every((id) => !productsByChannelId[id]?.length || Boolean(settings.formatIds[id]));

  if (!form.publisherIds.length) invalid.push("Publishing channel");
  if (!form.date) invalid.push("Date");
  if (!form.time) invalid.push("Time");
  if (!publicationPost || ownPosts.some((post) => !post)) invalid.push("Publication post");
  if (desiredPlacements.some(({ placements }) => placements.some(({ scheduledAt }) => !scheduledAt))) {
    invalid.push("Date and time");
  }
  if (!hasFormats(form.publisherIds, form.publisherSettings)) invalid.push("Ad format");
  if (form.additionalPublisherPosts?.some((item) =>
    (!hasCrossPromotionPostContent(item.post) && !later(item)) || !hasFormats(form.publisherIds, item.settings)
  )) invalid.push("Additional publication");

  if (kind === "DIRECT_MUTUAL") {
    if (!hasCrossPromotionPostContent(form.post) && !later({ post: form.post, answer: form.mainPublication?.answer })) invalid.push("Post text");
    if (form.targets.some((target) =>
      !target.telegramChannelId || (!(pendingAllowed && canDefer && form.outboundMode === "PROMO" && isExplicitPartnerLater(target)) &&
        (!target.inviteLinkId || (form.outboundMode === "PROMO" && !target.promoId && !(target.customPost && hasCrossPromotionPostContent(target.customPost)))))
    )) invalid.push("Partner channel, invite link or promo");
    if (form.targets.length && form.outboundMode === "CUSTOM" && !hasCrossPromotionPostContent(form.outboundPost)) {
      invalid.push("Outbound post");
    }
  }

  return invalid;
}

const PARTNER_SIDE_FIELDS = new Set(["Partner channel, invite link or promo", "Outbound post"]);

/** The collapsible form section that holds an invalid field. */
export function crossPromotionFieldSection(field: string): "My side" | "Partner side" {
  return PARTNER_SIDE_FIELDS.has(field) ? "Partner side" : "My side";
}

/** "My side → Post text", so the error says where the hidden field lives. */
export function formatInvalidCrossPromotionFields(fields: readonly string[], tx: UiText = (text) => text): string {
  return fields.map((field) => `${tx(crossPromotionFieldSection(field))} → ${tx(field)}`).join(", ");
}

export function canSubmitCrossPromotion(args: SubmitArgs): boolean {
  return invalidCrossPromotionFields(args).length === 0;
}
