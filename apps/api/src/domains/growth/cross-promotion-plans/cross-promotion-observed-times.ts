import type {
  CrossPromotionChannelPlacementInput,
  CrossPromotionPlacementPost,
} from '@telegram-system/shared';

type Slot = CrossPromotionChannelPlacementInput & { publicationId?: string };
type Link = {
  telegramChannelId: string;
  managedPostId: string;
  publicationId?: string | null;
};
export type ManagedPostTime = {
  status: string;
  scheduledAt: Date | null;
  telegramRemoteStatus: string;
  deliveryClaimOwner: string | null;
};

/**
 * A post whose Telegram outcome is being changed or was not observed. Its
 * real time is unproven, so nothing may delete it on a stored deadline.
 */
export const isTimeUncertain = (post: ManagedPostTime | undefined) =>
  Boolean(
    post &&
    post.status !== 'PUBLISHED' &&
    (post.telegramRemoteStatus === 'UNKNOWN' || post.deliveryClaimOwner),
  );

/**
 * The managed post is the source of truth for when an unpublished slot goes
 * out. A plan write can be lost after Telegram accepted a move; the slot then
 * takes the post's own time, and its auto-delete window moves with it.
 */
function observedSlot<T extends Slot>(slot: T, post?: ManagedPostTime): T {
  if (!post?.scheduledAt || post.status === 'PUBLISHED') return slot;
  const at = post.scheduledAt.getTime();
  const configuredAt = Date.parse(slot.scheduledAt);
  if (at === configuredAt) return slot;
  const duration = slot.deleteAt
    ? Date.parse(slot.deleteAt) - configuredAt
    : NaN;
  return {
    ...slot,
    scheduledAt: new Date(at).toISOString(),
    deleteAt:
      Number.isFinite(duration) && duration > 0
        ? new Date(at + duration).toISOString()
        : (slot.deleteAt ?? null),
  };
}

/** Slots in order; a post is applied only to the one slot it can belong to. */
export function withObservedTimes<T extends Slot>(
  slots: T[],
  links: Link[],
  posts: Map<string, ManagedPostTime>,
): T[] {
  const postBySlot = new Map<T, ManagedPostTime>();
  for (const link of links) {
    const owners = slots.filter(
      (slot) =>
        slot.telegramChannelId === link.telegramChannelId &&
        (!link.publicationId || slot.publicationId === link.publicationId),
    );
    const post = posts.get(link.managedPostId);
    if (owners.length === 1 && post) postBySlot.set(owners[0], post);
  }
  return slots.map((slot) => observedSlot(slot, postBySlot.get(slot)));
}

/** The stored publication post with every publisher slot at its real time. */
export function withObservedPublisherTimes(
  post: CrossPromotionPlacementPost,
  links: Link[],
  posts: Map<string, ManagedPostTime>,
): CrossPromotionPlacementPost {
  if (!links.length) return post;
  if (post.publisherPublications?.length) {
    const slots = post.publisherPublications.flatMap((publication) =>
      publication.placements.map((placement) => ({
        ...placement,
        publicationId: publication.id,
      })),
    );
    const observed = withObservedTimes(slots, links, posts);
    let index = 0;
    return {
      ...post,
      publisherPublications: post.publisherPublications.map((publication) => ({
        ...publication,
        placements: publication.placements.map((placement) => {
          const { scheduledAt, deleteAt } = observed[index++];
          return { ...placement, scheduledAt, deleteAt };
        }),
      })),
    };
  }
  if (!post.publisherPlacements?.length) return post;
  return {
    ...post,
    publisherPlacements: withObservedTimes(
      post.publisherPlacements,
      links,
      posts,
    ),
  };
}
