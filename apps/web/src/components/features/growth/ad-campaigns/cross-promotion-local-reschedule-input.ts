import type {
  CreateCrossPromotionPlanPayload,
  CrossPromotionRescheduleCommand,
  CrossPromotionPlan,
  CrossPromotionPublicationItem,
} from "@telegram-system/shared";

type Input = Omit<CrossPromotionRescheduleCommand, "clientCommandId">;
const legacyId = "legacy-publisher-publication";
const key = (id: string | null | undefined, channelId: string) =>
  JSON.stringify([id ?? legacyId, channelId]);
const publications = (
  plan: CreateCrossPromotionPlanPayload,
): CrossPromotionPublicationItem[] =>
  plan.publicationPost.publisherPublications?.length
    ? plan.publicationPost.publisherPublications
    : [
        {
          id: legacyId,
          post: plan.publicationPost,
          placements:
            plan.publicationPost.publisherPlacements ??
            plan.publisherChannelIds.map((telegramChannelId) => ({
              telegramChannelId,
              scheduledAt: plan.scheduledAt,
            })),
        },
      ];
const duration = (slot: CrossPromotionPublicationItem["placements"][number]) =>
  slot.deleteAt
    ? Date.parse(slot.deleteAt) - Date.parse(slot.scheduledAt)
    : null;

const ids = (values: string[]) => JSON.stringify([...values].sort());
const partnerSlots = (plan: CreateCrossPromotionPlanPayload) =>
  JSON.stringify(
    (plan.publicationPost.partnerPlacements ?? [])
      .map((slot) =>
        JSON.stringify([
          slot.telegramChannelId,
          Date.parse(slot.scheduledAt),
          duration(slot),
          slot.telegramAdProductId ?? null,
        ]),
      )
      .sort(),
  );
const postIdentity = (
  post: CreateCrossPromotionPlanPayload["publicationPost"]["partnerPublicationPost"],
) =>
  JSON.stringify({
    title: post?.title ?? "",
    text: post?.text ?? "",
    plainText: post?.plainText ?? "",
    formattedHtml: post?.formattedHtml ?? "",
    imageUrls: post?.imageUrls ?? [],
    mediaItems: post?.mediaItems ?? [],
    buttonRows: post?.buttonRows ?? [],
  });

function unchangedPartnerAndChannels(
  plan: CrossPromotionPlan,
  next: CreateCrossPromotionPlanPayload,
) {
  return (
    plan.kind === next.kind &&
    ids(plan.publisherChannelIds) === ids(next.publisherChannelIds) &&
    ids(plan.partnerChannelIds) === ids(next.partnerChannelIds) &&
    partnerSlots(plan) === partnerSlots(next) &&
    (plan.publicationPost.iconId ?? null) ===
      (next.publicationPost.iconId ?? null) &&
    (plan.publicationPost.partnerPostSource ?? "PROMO") ===
      (next.publicationPost.partnerPostSource ?? "PROMO") &&
    postIdentity(plan.publicationPost.partnerPublicationPost) ===
      postIdentity(next.publicationPost.partnerPublicationPost)
  );
}

function promotionScheduleInput(
  plan: CrossPromotionPlan,
  next: CreateCrossPromotionPlanPayload,
  mode: "LOCAL" | "TELEGRAM_NATIVE" | "MIXED",
  only?: { publicationId: string; channelId: string },
): Input | null {
  if (
    !["SCHEDULED", "ACTIVE"].includes(plan.status) ||
    !Number.isFinite(Date.parse(plan.updatedAt))
  )
    return null;
  if (!only && !unchangedPartnerAndChannels(plan, next)) return null;
  const old = publications(plan);
  const desired = publications(next);
  const nextSlots = new Map(
    desired.flatMap((publication) =>
      publication.placements.map(
        (slot) => [key(publication.id, slot.telegramChannelId), slot] as const,
      ),
    ),
  );
  const oldSlots = old.flatMap((publication) =>
    publication.placements.map((slot) => ({
      publicationId: publication.id,
      slot,
    })),
  );
  if (!only && nextSlots.size !== oldSlots.length) return null;
  const links = new Map(
    plan.placementPostIds.map((link) => [
      key(link.publicationId, link.telegramChannelId),
      link,
    ]),
  );
  const changes: Input["changes"] = [];
  const modes = new Set<string>();
  for (const { publicationId, slot } of oldSlots) {
    if (
      only &&
      (only.publicationId !== publicationId ||
        only.channelId !== slot.telegramChannelId)
    )
      continue;
    // Legacy single-publication forms expose publisher-1 while the persisted
    // link has no publication ID. It can be mapped only when unambiguous.
    const nextSlot =
      nextSlots.get(key(publicationId, slot.telegramChannelId)) ??
      (publicationId === legacyId && desired.length === 1
        ? desired[0].placements.find(
            (item) => item.telegramChannelId === slot.telegramChannelId,
          )
        : undefined);
    if (
      !nextSlot ||
      (slot.telegramAdProductId ?? null) !==
        (nextSlot.telegramAdProductId ?? null) ||
      duration(slot) !== duration(nextSlot) ||
      (slot.expectedViews ?? null) !== (nextSlot.expectedViews ?? null)
    )
      return null;
    if (Date.parse(slot.scheduledAt) === Date.parse(nextSlot.scheduledAt))
      continue;
    const link = links.get(key(publicationId, slot.telegramChannelId));
    if (
      !link?.schedule ||
      (mode !== "MIXED" && link.schedule.mode !== mode) ||
      Date.parse(link.schedule.scheduledAt) !== Date.parse(slot.scheduledAt) ||
      !Number.isFinite(Date.parse(nextSlot.scheduledAt))
    )
      return null;
    modes.add(link.schedule.mode);
    changes.push({
      publicationId: publicationId === legacyId ? null : publicationId,
      channelId: slot.telegramChannelId,
      postId: link.managedPostId,
      expectedRevision: link.schedule.updatedAt,
      originalScheduledAt: new Date(slot.scheduledAt).toISOString(),
      scheduledAt: new Date(nextSlot.scheduledAt).toISOString(),
    });
  }
  if (mode === "MIXED" && modes.size !== 2) return null;
  return changes.length
    ? {
        expectedPlanRevision: new Date(plan.updatedAt).toISOString(),
        changes: changes.sort((left, right) =>
          left.postId.localeCompare(right.postId),
        ),
      }
    : null;
}

export function localPromotionScheduleInput(
  plan: CrossPromotionPlan,
  next: CreateCrossPromotionPlanPayload,
  only?: { publicationId: string; channelId: string },
) {
  return promotionScheduleInput(plan, next, "LOCAL", only);
}
export function nativePromotionScheduleInput(
  plan: CrossPromotionPlan,
  next: CreateCrossPromotionPlanPayload,
  only?: { publicationId: string; channelId: string },
) {
  return promotionScheduleInput(plan, next, "TELEGRAM_NATIVE", only);
}

export function mixedPromotionScheduleInput(
  plan: CrossPromotionPlan,
  next: CreateCrossPromotionPlanPayload,
  only?: { publicationId: string; channelId: string },
) {
  return promotionScheduleInput(plan, next, "MIXED", only);
}
