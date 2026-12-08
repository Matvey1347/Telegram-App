import type {
  CrossPromotionChannelPlacementInput,
  CrossPromotionPlacementPost,
} from '@telegram-system/shared';
import type { ScheduledPost } from './cross-promotion-placement-input';

const LEGACY_PUBLICATION_ID = 'legacy-publisher-publication';

export type PublisherSlot = {
  publicationId: string;
  placement: CrossPromotionChannelPlacementInput;
};

export type PublisherTimeChange = PublisherSlot & {
  previous: CrossPromotionChannelPlacementInput;
};

type SlotSource = {
  id: string;
  placements: CrossPromotionChannelPlacementInput[];
};

function publisherSlots(post: CrossPromotionPlacementPost): PublisherSlot[] {
  const publications: SlotSource[] = post.publisherPublications?.length
    ? post.publisherPublications
    : [
        {
          id: LEGACY_PUBLICATION_ID,
          placements: post.publisherPlacements ?? [],
        },
      ];
  return publications.flatMap((publication) =>
    publication.placements.map((placement) => ({
      publicationId: publication.id,
      placement,
    })),
  );
}

const slotKey = (publicationId: string, channelId: string) =>
  `${publicationId}:${channelId}`;

function partnerSlotsKey(post: CrossPromotionPlacementPost) {
  const placements = post.partnerPublications?.length
    ? post.partnerPublications.flatMap((publication) => publication.placements)
    : (post.partnerPlacements ?? []);
  return JSON.stringify(
    placements
      .map(({ telegramChannelId, scheduledAt }) =>
        JSON.stringify([telegramChannelId, Date.parse(scheduledAt)]),
      )
      .sort(),
  );
}

/**
 * Compares two versions of one plan. A publisher slot is identified by its
 * publication and channel; a time-only edit changes nothing else, including
 * the partner side.
 */
export function publisherTimeChanges(
  stored: CrossPromotionPlacementPost,
  next: CrossPromotionPlacementPost,
) {
  const before = new Map(
    publisherSlots(stored).map((slot) => [
      slotKey(slot.publicationId, slot.placement.telegramChannelId),
      slot,
    ]),
  );
  // A legacy plan stores one implicit publication; the editor sends it with
  // its own id.
  const legacy =
    !stored.publisherPublications?.length &&
    next.publisherPublications?.length === 1;
  const after = publisherSlots(next).map((slot) =>
    legacy ? { ...slot, publicationId: LEGACY_PUBLICATION_ID } : slot,
  );
  const previousOf = (slot: PublisherSlot) =>
    before.get(slotKey(slot.publicationId, slot.placement.telegramChannelId));
  const sameSlots =
    before.size === after.length &&
    partnerSlotsKey(stored) === partnerSlotsKey(next) &&
    after.every((slot) => {
      const previous = previousOf(slot);
      return (
        previous &&
        (previous.placement.telegramAdProductId ?? null) ===
          (slot.placement.telegramAdProductId ?? null)
      );
    });
  const changed: PublisherTimeChange[] = after.flatMap((slot) => {
    const previous = previousOf(slot)?.placement;
    return previous &&
      Date.parse(previous.scheduledAt) !==
        Date.parse(slot.placement.scheduledAt)
      ? [{ ...slot, previous }]
      : [];
  });
  return { sameSlots, changed };
}

/**
 * The stored placement moved to a new instant. Its auto-delete keeps the
 * stored duration; a client-supplied deleteAt is never trusted here.
 */
export function movedPlacement(
  previous: CrossPromotionChannelPlacementInput,
  scheduledAt: number,
): CrossPromotionChannelPlacementInput {
  const duration = previous.deleteAt
    ? Date.parse(previous.deleteAt) - Date.parse(previous.scheduledAt)
    : NaN;
  return {
    ...previous,
    scheduledAt: new Date(scheduledAt).toISOString(),
    deleteAt:
      Number.isFinite(duration) && duration > 0
        ? new Date(scheduledAt + duration).toISOString()
        : null,
  };
}

export function slotPlacement(
  placements: ScheduledPost[],
  slot: PublisherSlot,
) {
  return placements.find(
    (placement) =>
      (placement.publicationId ?? LEGACY_PUBLICATION_ID) ===
        slot.publicationId &&
      placement.telegramChannelId === slot.placement.telegramChannelId,
  );
}

/** Returns the stored post with one slot replaced by its moved placement. */
export function withPublisherSlot(
  post: CrossPromotionPlacementPost,
  slot: PublisherSlot,
): CrossPromotionPlacementPost {
  const replace = (placements: CrossPromotionChannelPlacementInput[]) =>
    placements.map((placement) =>
      placement.telegramChannelId === slot.placement.telegramChannelId
        ? slot.placement
        : placement,
    );
  if (!post.publisherPublications?.length)
    return {
      ...post,
      publisherPlacements: replace(post.publisherPlacements ?? []),
    };
  return {
    ...post,
    publisherPublications: post.publisherPublications.map((publication) =>
      publication.id === slot.publicationId
        ? { ...publication, placements: replace(publication.placements) }
        : publication,
    ),
  };
}

export function earliestPublisherAt(post: CrossPromotionPlacementPost) {
  const times = publisherSlots(post)
    .map((slot) => Date.parse(slot.placement.scheduledAt))
    .filter(Number.isFinite);
  return times.length ? new Date(Math.min(...times)) : null;
}
