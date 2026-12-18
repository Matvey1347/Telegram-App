import type {
  CreateCrossPromotionPlanPayload,
  CrossPromotionPlan,
} from "@telegram-system/shared";

export function shouldUpdateHistoricalPromotion(
  plan: CrossPromotionPlan | null,
  now = Date.now(),
) {
  return Boolean(
    plan &&
      plan.status !== "DRAFT" &&
      new Date(plan.scheduledAt).getTime() <= now,
  );
}

const slotKeys = (post: CrossPromotionPlan["publicationPost"]) =>
  (post.publisherPublications ?? []).flatMap((publication) =>
    publication.placements.map((placement) => ({
      key: `${publication.id}:${placement.telegramChannelId}`,
      scheduledAt: placement.scheduledAt,
    })),
  );

/**
 * A started promotion is saved as history only (the database, never
 * Telegram). A partner post added to it that is still ahead must be scheduled
 * in Telegram, so it takes its own route.
 */
export function addsUnsentPublication(
  plan: CrossPromotionPlan,
  payload: CreateCrossPromotionPlanPayload,
  now = Date.now(),
) {
  const stored = new Set(slotKeys(plan.publicationPost).map(({ key }) => key));
  return slotKeys(payload.publicationPost).some(
    ({ key, scheduledAt }) =>
      !stored.has(key) && new Date(scheduledAt).getTime() > now,
  );
}
