import type { CreateCrossPromotionPlanPayload, CrossPromotionPlan, TelegramSystemBotPostDraft, UpdateCrossPromotionPlanDetails } from "@telegram-system/shared";
import { wirePromotionTargets } from "./cross-promotion-wire-targets";

export function publicationEditDetails(plan: CrossPromotionPlan, payload: CreateCrossPromotionPlanPayload): UpdateCrossPromotionPlanDetails {
  const direct = payload.kind === "DIRECT_MUTUAL";
  const mode = payload.publicationPost.partnerPostSource ?? "PROMO";
  const sourceChanged = direct && mode !== (plan.publicationPost.partnerPostSource ?? "PROMO");
  const postChanged = direct && mode === "CUSTOM" && postFingerprint(payload.publicationPost.partnerPublicationPost ?? undefined) !== postFingerprint(plan.publicationPost.partnerPublicationPost ?? undefined);
  return {
    title: payload.title,
    ...(payload.publicationPost.iconId !== plan.publicationPost.iconId ? { iconId: payload.publicationPost.iconId } : {}),
    advertiserId: payload.advertiserId,
    partnerTelegramUsername: payload.partnerTelegramUsername,
    ...(direct && (promotionTargetsChanged(plan, payload.targets) || sourceChanged) ? { targets: wirePromotionTargets(payload.targets, plan.targets) } : {}),
    ...(sourceChanged ? { partnerPostSource: mode } : {}),
    ...(postChanged ? { partnerPublicationPost: payload.publicationPost.partnerPublicationPost } : {}),
  };
}

/** Local ids for old duplicate rows are not themselves a tracking edit. */
export function promotionTargetsChanged(plan: CrossPromotionPlan | null | undefined, targets: CreateCrossPromotionPlanPayload["targets"]) {
  const comparable = wirePromotionTargets(targets, plan?.targets ?? []).map((target) => {
    if (!target.clientId?.startsWith("legacy-") || plan?.targets.some((saved) => saved.clientId === target.clientId)) return target;
    const persisted = { ...target };
    delete persisted.clientId;
    return persisted;
  });
  return JSON.stringify(comparable) !== JSON.stringify(plan?.targets ?? []);
}

export const postFingerprint = (post: TelegramSystemBotPostDraft | undefined) => JSON.stringify({
  title: post?.title ?? "", text: post?.text ?? "", plainText: post?.plainText ?? "", formattedHtml: post?.formattedHtml ?? "",
  imageUrls: post?.imageUrls ?? [], mediaItems: post?.mediaItems ?? [], buttonRows: post?.buttonRows ?? [],
});

export const hasInlineButtons = (post: TelegramSystemBotPostDraft | undefined) =>
  Boolean(post?.buttonRows?.some((row) => row.length));

type Slot = { telegramChannelId: string; scheduledAt: string; telegramAdProductId?: string | null };
type PublicationSlots = { id: string; placements: Slot[] };

function scheduleKey(publications: PublicationSlots[]) {
  return JSON.stringify(publications.map(({ id, placements }) => [
    id,
    placements.map(({ telegramChannelId, scheduledAt, telegramAdProductId }) =>
      JSON.stringify([telegramChannelId, Date.parse(scheduledAt), telegramAdProductId || null]),
    ).sort(),
  ]));
}

export function promotionScheduleChanged(plan: CrossPromotionPlan, desired: PublicationSlots[]) {
  return scheduleKey(plan.publicationPost.publisherPublications?.length
    ? plan.publicationPost.publisherPublications
    : [{ id: "publisher-1", placements: plan.publicationPost.publisherPlacements ??
      plan.publisherChannelIds.map((telegramChannelId) => ({ telegramChannelId, scheduledAt: plan.scheduledAt })) }],
  ) !== scheduleKey(desired);
}
