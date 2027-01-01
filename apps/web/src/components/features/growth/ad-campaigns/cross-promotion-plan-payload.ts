import type {
  CrossPromotionChannelPlacementInput,
  CrossPromotionPlan,
  CrossPromotionPlanKind,
  CrossPromotionTargetInput,
  ScheduleCrossPromotionPlanPayload,
  TelegramSystemBotPostDraft,
} from "@telegram-system/shared";
import type { PostAnswer } from "./cross-promotion-plan-draft";
import { isExplicitPartnerLater } from "./cross-promotion-submit-validation";
import { wirePromotionTargets } from "./cross-promotion-wire-targets";
import type { EditSource } from "./mutual-promotion/v2/edit-source-validation";
import { splitPendingExits } from "./mutual-promotion/v2/pending-exits";
import { ownPromotionTargets } from "./own-promotion-publications";
import { renderSelectedPromoDraft } from "./promo-invite-template";
import type { useCrossPromotionDraftState } from "./use-cross-promotion-draft-state";

/** What a plan is sent to the API as; null when it holds no publication of our side. Sends nothing itself. */
export function buildCrossPromotionPlanPayload({
  kind, initial, state, effectiveTitle, advertiserId, allowPending, deferred, deferredExits, canSaveDraft,
  uniqueLinks, ownPosts, publicationPost, publisherPlacements, additionalPlacements, mainPublicationId, partnerPlacements, resolvedTarget,
}: {
  kind: CrossPromotionPlanKind;
  initial: CrossPromotionPlan | null;
  state: ReturnType<typeof useCrossPromotionDraftState>;
  effectiveTitle: string;
  advertiserId: string | null;
  /** Posts added later are kept as debts instead of being refused. */
  allowPending: boolean;
  deferred: boolean;
  deferredExits: readonly { id: string }[];
  canSaveDraft: boolean;
  /** Every own channel has its own invite link, so its own post. */
  uniqueLinks: boolean;
  ownPosts: readonly (TelegramSystemBotPostDraft | null)[];
  publicationPost: TelegramSystemBotPostDraft;
  publisherPlacements: CrossPromotionChannelPlacementInput[];
  additionalPlacements: { id: string; post: TelegramSystemBotPostDraft; answer?: PostAnswer; placements: CrossPromotionChannelPlacementInput[] }[];
  mainPublicationId: string;
  partnerPlacements: CrossPromotionChannelPlacementInput[];
  resolvedTarget: (target: CrossPromotionTargetInput, index: number) => EditSource | undefined;
}) {
  const { iconId, outboundMode, outboundPost, partnerTelegram, post, publisherIds, targets } = state;
  const candidates = [
    ...(uniqueLinks ? publisherPlacements.map((slot, index) => {
      const draft = ownPosts[index]!;
      return {
        id: `publisher-${slot.telegramChannelId}`,
        post: { ...draft, title: draft.title.trim() || effectiveTitle },
        placements: [slot],
      };
    }) : [{
      id: allowPending ? state.mainPublication?.id ?? mainPublicationId : mainPublicationId,
      answer: allowPending ? state.mainPublication?.answer : undefined,
      post: {
        ...publicationPost,
        title: publicationPost.title.trim() || effectiveTitle,
      },
      placements: publisherPlacements,
    }]),
    ...additionalPlacements.map((publication) => ({
      ...publication,
      post: { ...publication.post, title: publication.post.title.trim() || effectiveTitle },
    })),
  ];
  const { ready, pending } = allowPending ? splitPendingExits(candidates) : { ready: candidates, pending: [] };
  const publisherPublications = ready.map(({ id, post: itemPost, placements }, index) => ({ id: allowPending && index === 0 ? "publisher-1" : id, post: itemPost, placements }));
  const firstPublication = publisherPublications[0];
  if (!firstPublication && !pending.length) return null;
  const sentPost = allowPending ? firstPublication?.post ?? publicationPost : publicationPost;
  const sentPlacements = allowPending ? firstPublication?.placements ?? [] : publisherPlacements;
  const scheduledAt = new Date(
    Math.min(
      ...(publisherPublications.length ? publisherPublications : pending).flatMap((publication) =>
        publication.placements.map((placement) =>
          Date.parse(placement.scheduledAt),
        ),
      ),
    ),
  ).toISOString();
  const trackingBoundaries = [
    ...publisherPublications.flatMap(
      (publication) => publication.placements,
    ),
    ...partnerPlacements,
  ].flatMap((item) => {
    return item.deleteAt ? [new Date(item.deleteAt)] : [];
  });
  const wireTargets = wirePromotionTargets(targets, initial?.targets ?? []);
  const partnerPending = allowPending && outboundMode === "PROMO"
    ? targets.filter(isExplicitPartnerLater).map((target) => ({
      clientId: `partner-${wireTargets[targets.indexOf(target)]?.clientId ?? target.telegramChannelId}`, side: "PARTNER" as const,
      targetChannelId: target.telegramChannelId, placements: [],
    })) : [];
  const targetEntries = kind === "OWN_CHANNELS"
    ? ownPromotionTargets(targets, publisherIds).map((target, index) => ({ target, index }))
    : targets.map((target, index) => ({ target, index }))
      .filter(({ target }) => !(allowPending && outboundMode === "PROMO" && isExplicitPartnerLater(target)))
      .map(({ target: { partnerPostLater: _later, ...target }, index }) => ({ target, index }));
  const configuredTargets = kind === "OWN_CHANNELS"
    ? wirePromotionTargets(targetEntries.map(({ target }) => target), initial?.targets ?? [])
    : targetEntries.map(({ index }) => wireTargets[index]);
  return {
    kind,
    advertiserId: kind === "DIRECT_MUTUAL" ? advertiserId : null,
    partnerTelegramUsername:
      kind === "DIRECT_MUTUAL" ? partnerTelegram.trim() || null : null,
    title: effectiveTitle,
    publisherChannelIds: publisherIds,
    targets: configuredTargets,
    publicationPost: {
      ...sentPost,
      title: sentPost.title.trim() || effectiveTitle,
      iconId,
      ...(kind === "OWN_CHANNELS" && outboundMode === "CUSTOM" ? { ownSourcePost: post } : {}),
      partnerPostSource: outboundMode,
      publisherPlacements: sentPlacements,
      partnerPlacements,
      publisherPublications,
      partnerPublications: (kind === "DIRECT_MUTUAL" ? targetEntries : []).map(({ target, index: originalIndex }, index) => {
        const resolved = resolvedTarget(target, originalIndex);
        const previous = initial?.publicationPost.partnerPublications?.find((item) => target.clientId && item.target?.clientId === target.clientId)
          ?? (target.clientId?.startsWith("legacy-") ? initial?.publicationPost.partnerPublications?.[originalIndex] : undefined);
        const generated =
          target.customPost ?? (outboundMode === "PROMO" && resolved?.promo && resolved.inviteLink
            ? renderSelectedPromoDraft(
                resolved.promo,
                resolved.inviteLink.url,
              )
            : outboundPost);
        return {
          id: previous?.id ?? (configuredTargets[index]?.clientId ? `partner-${configuredTargets[index].clientId}` : `partner-${index + 1}`),
          target: configuredTargets[index],
          post: generated,
          placements: partnerPlacements,
        };
      }),
      partnerPublicationPost: (() => {
        if (outboundMode === "CUSTOM") return outboundPost;
        const first = targetEntries[0];
        if (first?.target.customPost) return first.target.customPost;
        const resolved = first ? resolvedTarget(first.target, first.index) : undefined;
        return resolved?.promo && resolved.inviteLink
          ? renderSelectedPromoDraft(
              resolved.promo,
              resolved.inviteLink.url,
            )
          : null;
      })(),
    },
    scheduledAt,
    trackingEndsAt: trackingBoundaries.length
      ? new Date(
          Math.max(...trackingBoundaries.map((item) => item.getTime())),
        ).toISOString()
      : null,
    ...(pending.length || partnerPending.length ? { pendingPlacements: [...pending, ...partnerPending] } : {}),
    // These debts are rows of this form, so what it holds now comes instead of them; the candidates are what a failed first try saved.
    ...(allowPending && initial && (deferred || canSaveDraft) ? { replacedPendingIds: [...new Set([...deferredExits, ...candidates].map(({ id }) => id))] } : {}),
  } satisfies ScheduleCrossPromotionPlanPayload;
}
