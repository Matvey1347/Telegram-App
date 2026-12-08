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

/**
 * Compares the publisher delivery slots of two versions of one plan. A slot is
 * identified by its publication and channel; only its time may differ.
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
  const after = publisherSlots(next);
  const sameSlots =
    before.size === after.length &&
    after.every((slot) => {
      const previous = before.get(
        slotKey(slot.publicationId, slot.placement.telegramChannelId),
      );
      return (
        previous &&
        (previous.placement.telegramAdProductId ?? null) ===
          (slot.placement.telegramAdProductId ?? null)
      );
    });
  const changed = after.filter((slot) => {
    const previous = before.get(
      slotKey(slot.publicationId, slot.placement.telegramChannelId),
    );
    return (
      previous &&
      Date.parse(previous.placement.scheduledAt) !==
        Date.parse(slot.placement.scheduledAt)
    );
  });
  return { sameSlots, changed };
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
