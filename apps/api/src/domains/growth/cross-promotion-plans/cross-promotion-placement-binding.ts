import type { CrossPromotionPlacementPost } from '@telegram-system/shared';

type Slot = { telegramChannelId: string; publicationId?: string | null };
type Link = { telegramChannelId: string; publicationId?: string | null };

/** Names no slot, ever: the post's slot could not be proven. */
export const UNBOUND_PUBLICATION_ID = 'unbound';

/**
 * The configured slot a stored Telegram post belongs to, never guessed. A
 * named link keeps the one slot of that name. An unnamed link (written before
 * links carried names) is proven only in a plan with one publication, as the
 * one post of the one slot of its channel. Anything else stays unbound: the
 * post gets no deadline and is never deleted by the plan.
 */
export function placementSlot<T extends Slot>(
  slots: T[],
  link: Link,
  links: Link[],
): T | undefined {
  const channel = slots.filter(
    (slot) => slot.telegramChannelId === link.telegramChannelId,
  );
  if (link.publicationId) {
    const named = channel.filter(
      (slot) => slot.publicationId === link.publicationId,
    );
    return named.length === 1 ? named[0] : undefined;
  }
  const publications = new Set(slots.map((slot) => slot.publicationId ?? ''));
  const unnamed = links.filter(
    (other) =>
      !other.publicationId &&
      other.telegramChannelId === link.telegramChannelId,
  );
  return publications.size <= 1 && channel.length === 1 && unnamed.length === 1
    ? channel[0]
    : undefined;
}

/**
 * Records every link's binding by name, so no later change (a removed slot,
 * a combined plan) can make an unproven binding look proven. `nameOf` gives
 * the bound slot's name after the change; no name means unbound.
 */
export function recordBindings<L extends Link, T extends Slot>(
  slots: T[],
  links: L[],
  nameOf: (slot: T) => string | undefined,
): Array<L & { publicationId: string }> {
  return links.map((link) => {
    const slot = placementSlot(slots, link, links);
    return {
      ...link,
      publicationId: (slot && nameOf(slot)) || UNBOUND_PUBLICATION_ID,
    };
  });
}

/**
 * Combining history plans renames each publication to `<planId>:<id>`; the
 * stored links are renamed with it, from the plan's own bindings. A link the
 * plan could not bind (including the oldest plans, which have no placements
 * to combine) becomes unbound instead of inheriting another slot's deadline.
 */
export function renameMergedLinks<L extends Link>(
  planId: string,
  post: CrossPromotionPlacementPost,
  links: L[],
): Array<L & { publicationId: string }> {
  const slots: Array<Slot & { name: string }> = post.publisherPublications
    ?.length
    ? post.publisherPublications.flatMap((item, index) =>
        item.placements.map((placement) => ({
          telegramChannelId: placement.telegramChannelId,
          publicationId: item.id,
          name: `${planId}:${item.id || index + 1}`,
        })),
      )
    : (post.publisherPlacements ?? []).map((placement) => ({
        telegramChannelId: placement.telegramChannelId,
        publicationId: undefined,
        name: `${planId}:publisherPublications:1`,
      }));
  return recordBindings(slots, links, (slot) => slot.name);
}

/** The stored links of plans being combined, renamed with their publications. */
export const renamePlansLinks = (
  plans: Array<{
    id: string;
    publicationPost: unknown;
    placementPostIds: unknown;
  }>,
) =>
  plans.map((plan) =>
    renameMergedLinks(
      plan.id,
      (plan.publicationPost ?? {}) as CrossPromotionPlacementPost,
      Array.isArray(plan.placementPostIds)
        ? (plan.placementPostIds as Array<Link & { managedPostId: string }>)
        : [],
    ),
  );
