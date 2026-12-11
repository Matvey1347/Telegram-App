import type { CrossPromotionPlacementPost } from '@telegram-system/shared';

type Slot = { telegramChannelId: string; publicationId?: string | null };
type Link = { telegramChannelId: string; publicationId?: string | null };

/**
 * The configured slot a stored Telegram post belongs to, independent of slot
 * order and never guessed. A link that names its slot keeps it; a link
 * without a name belongs to the only slot of its channel. Anything else (a
 * name no slot carries, several slots on the channel) stays unbound: its post
 * gets no deadline and is never deleted by the plan.
 */
export function placementSlot<T extends Slot>(
  slots: T[],
  link: Link,
): T | undefined {
  const channel = slots.filter(
    (slot) => slot.telegramChannelId === link.telegramChannelId,
  );
  const candidates = link.publicationId
    ? channel.filter((slot) => slot.publicationId === link.publicationId)
    : channel;
  return candidates.length === 1 ? candidates[0] : undefined;
}

/**
 * Combining history plans renames each publication to `<planId>:<id>`. The
 * stored links are renamed with it, from the plan's own data: a named link to
 * its publication's new name, an unnamed one to the only publication of its
 * channel. A link that cannot be renamed safely keeps its old form and stays
 * unbound.
 */
export function renameMergedLinks<L extends Link>(
  planId: string,
  post: CrossPromotionPlacementPost,
  links: L[],
): L[] {
  const publications = post.publisherPublications?.length
    ? post.publisherPublications.map((item, index) => ({
        name: `${planId}:${item.id || index + 1}`,
        id: item.id,
        channels: item.placements.map(
          (placement) => placement.telegramChannelId,
        ),
      }))
    : [
        {
          name: `${planId}:publisherPublications:1`,
          id: undefined,
          channels: (post.publisherPlacements ?? []).map(
            (placement) => placement.telegramChannelId,
          ),
        },
      ];
  return links.map((link) => {
    const owners = publications.filter((publication) =>
      link.publicationId
        ? publication.id === link.publicationId
        : publication.channels.includes(link.telegramChannelId),
    );
    return owners.length === 1
      ? { ...link, publicationId: owners[0].name }
      : link;
  });
}
