type Slot = {
  telegramChannelId: string;
  publicationId?: string | null;
  scheduledAt: string;
};
type Link = { telegramChannelId: string; publicationId?: string | null };

const minute = (instant: number) => Math.floor(instant / 60_000);

/**
 * The configured slot a stored Telegram post belongs to, independent of the
 * order of slots. A link that names its slot keeps it. A link without an id
 * (written before ids existed), or with an id no slot carries any more
 * (renamed when history plans were combined), belongs to the only slot of its
 * channel, else to the one slot scheduled at the post's own time. Anything
 * else stays unbound: its post gets no deadline rather than a neighbour's.
 */
export function placementSlot<T extends Slot>(
  slots: T[],
  link: Link,
  postScheduledAt: Date | null | undefined,
): T | undefined {
  const channel = slots.filter(
    (slot) => slot.telegramChannelId === link.telegramChannelId,
  );
  if (link.publicationId) {
    const named = channel.filter(
      (slot) => slot.publicationId === link.publicationId,
    );
    if (named.length) return named.length === 1 ? named[0] : undefined;
  } else if (channel.length === 1) return channel[0];
  if (!postScheduledAt) return undefined;
  const atPostTime = channel.filter(
    (slot) =>
      minute(Date.parse(slot.scheduledAt)) ===
      minute(postScheduledAt.getTime()),
  );
  return atPostTime.length === 1 ? atPostTime[0] : undefined;
}
