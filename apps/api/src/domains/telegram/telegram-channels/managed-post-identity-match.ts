import type { PrismaService } from '../../../prisma/prisma.service';

type IdentityMatch = {
  messageIds: string[];
  matchedMessage: { id: string; date: string | null };
};

/**
 * Telegram releases a native schedule within a minute after its stored
 * instant; one second of slack covers sub-second stored instants.
 */
const OWN_SLOT_EARLY_MS = 1_000;
const OWN_SLOT_LATE_MS = 90_000;

/**
 * Picks the one publication that identifies a post among content matches.
 * Several matches are ambiguous and never guessed. Only when `ownSlot` is set
 * (automatic confirmation) is the single publication released at the post's
 * own slot taken: posts sharing one visible text, such as a recurring caption,
 * otherwise match each other's messages forever.
 */
export function selectPublishedIdentityMatch<T extends IdentityMatch>(
  matches: T[],
  scheduledAt: Date | null,
  ownSlot: boolean,
): (T & { bySlot?: true }) | null {
  const byPublishedMessage = new Map<string, T>();
  for (const match of matches) {
    const current = byPublishedMessage.get(match.matchedMessage.id);
    if (!current || match.messageIds.length < current.messageIds.length) {
      byPublishedMessage.set(match.matchedMessage.id, match);
    }
  }
  const unique = [...byPublishedMessage.values()];
  if (unique.length <= 1) return unique[0] ?? null;
  if (!ownSlot || !scheduledAt) return null;
  const slotAt = scheduledAt.getTime();
  const atOwnSlot = unique.filter(({ matchedMessage }) => {
    if (matchedMessage.date === null) return false;
    const delay = new Date(matchedMessage.date).getTime() - slotAt;
    return delay >= -OWN_SLOT_EARLY_MS && delay <= OWN_SLOT_LATE_MS;
  });
  return atOwnSlot.length === 1 ? { ...atOwnSlot[0], bySlot: true } : null;
}

/**
 * A publication chosen by slot must not already identify another post of the
 * channel: two same-text posts scheduled seconds apart would otherwise let a
 * lost one take its neighbour's message.
 */
export async function unclaimedMatch<
  T extends { messageIds: string[]; bySlot?: true },
>(
  prisma: PrismaService,
  post: { id: string; telegramChannelId: string },
  match: T | null,
): Promise<T | null> {
  if (!match?.bySlot) return match;
  const holder = await prisma.telegramManagedPost.findFirst({
    where: {
      telegramChannelId: post.telegramChannelId,
      id: { not: post.id },
      telegramMessageIds: { hasSome: match.messageIds },
    },
    select: { id: true },
  });
  return holder ? null : match;
}
