import type { CreateCrossPromotionPlanPayload, CrossPromotionPlan, TelegramSystemBotPostDraft, UpdateCrossPromotionPlanDetails } from "@telegram-system/shared";

export function publicationEditDetails(plan: CrossPromotionPlan, payload: CreateCrossPromotionPlanPayload): UpdateCrossPromotionPlanDetails {
  return {
    title: payload.title,
    ...(payload.publicationPost.iconId !== plan.publicationPost.iconId ? { iconId: payload.publicationPost.iconId } : {}),
    advertiserId: payload.advertiserId,
    partnerTelegramUsername: payload.partnerTelegramUsername,
    ...(payload.kind === "DIRECT_MUTUAL" && JSON.stringify(plan.targets) !== JSON.stringify(payload.targets) ? { targets: payload.targets } : {}),
  };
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
