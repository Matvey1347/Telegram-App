import type {
  CreateCrossPromotionPlanPayload,
  CrossPromotionPlan,
  UpdateCrossPromotionPlanDetails,
} from "@telegram-system/shared";

type Slot = { telegramChannelId: string; scheduledAt: string; telegramAdProductId?: string | null };
type PublicationSlots = { id: string; placements: Slot[] };

function scheduleKey(publications: PublicationSlots[], withTime = true) {
  return JSON.stringify(publications.map(({ id, placements }) => [
    id,
    placements.map(({ telegramChannelId, scheduledAt, telegramAdProductId }) =>
      JSON.stringify([telegramChannelId, withTime ? Date.parse(scheduledAt) : null, telegramAdProductId || null]),
    ).sort(),
  ]));
}

function storedSlots(plan: CrossPromotionPlan): PublicationSlots[] {
  return plan.publicationPost.publisherPublications?.length
    ? plan.publicationPost.publisherPublications
    : [{ id: "publisher-1", placements: plan.publicationPost.publisherPlacements ??
      plan.publisherChannelIds.map((telegramChannelId) => ({ telegramChannelId, scheduledAt: plan.scheduledAt })) }];
}

export function promotionScheduleChanged(plan: CrossPromotionPlan, desired: PublicationSlots[]) {
  return scheduleKey(storedSlots(plan)) !== scheduleKey(desired);
}

/** Same publications, channels and formats: the edit only moves times. */
export function onlyPublicationTimesChanged(plan: CrossPromotionPlan, desired: PublicationSlots[]) {
  return promotionScheduleChanged(plan, desired) &&
    scheduleKey(storedSlots(plan), false) === scheduleKey(desired, false);
}

/** Plan-level details carried by a full edit payload. */
export function planDetailsFromPayload(
  plan: CrossPromotionPlan,
  payload: CreateCrossPromotionPlanPayload,
): UpdateCrossPromotionPlanDetails {
  return {
    title: payload.title,
    ...(payload.publicationPost.iconId !== plan.publicationPost.iconId ? { iconId: payload.publicationPost.iconId } : {}),
    advertiserId: payload.advertiserId,
    partnerTelegramUsername: payload.partnerTelegramUsername,
    ...(payload.kind === "DIRECT_MUTUAL" && JSON.stringify(plan.targets) !== JSON.stringify(payload.targets)
      ? { targets: payload.targets } : {}),
  };
}

function partnerSideKey(post: CrossPromotionPlan["publicationPost"]) {
  const placements = post.partnerPublications?.length
    ? post.partnerPublications.flatMap((publication) => publication.placements)
    : (post.partnerPlacements ?? []);
  return JSON.stringify([
    placements.map(({ telegramChannelId, scheduledAt }) => `${telegramChannelId}@${Date.parse(scheduledAt)}`).sort(),
    post.partnerPostSource ?? "PROMO",
    post.partnerPublicationPost?.text ?? null,
  ]);
}

/** A time-only move must not silently drop partner-side edits. */
export function partnerSideChanged(plan: CrossPromotionPlan, payload: CreateCrossPromotionPlanPayload) {
  return partnerSideKey(plan.publicationPost) !== partnerSideKey(payload.publicationPost);
}
