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
  claimed: ReadonlySet<string> = new Set(),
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
  const atOwnSlot = unique.filter(({ messageIds, matchedMessage }) => {
    // A message already identifying another post is not a candidate, so it
    // cannot keep this post ambiguous either.
    if (messageIds.some((id) => claimed.has(id))) return false;
    if (matchedMessage.date === null) return false;
    const delay = new Date(matchedMessage.date).getTime() - slotAt;
    return delay >= -OWN_SLOT_EARLY_MS && delay <= OWN_SLOT_LATE_MS;
  });
  return atOwnSlot.length === 1 ? { ...atOwnSlot[0], bySlot: true } : null;
}

/** Message IDs among `messageIds` that already identify another post. */
export async function claimedMessageIds(
  prisma: PrismaService,
  post: { id: string; telegramChannelId: string },
  messageIds: string[],
): Promise<Set<string>> {
  if (!messageIds.length) return new Set();
  const holders = await prisma.telegramManagedPost.findMany({
    where: {
      telegramChannelId: post.telegramChannelId,
      id: { not: post.id },
      telegramMessageIds: { hasSome: messageIds },
    },
    select: { telegramMessageIds: true },
  });
  return new Set(holders.flatMap((holder) => holder.telegramMessageIds));
}

/**
 * A publication chosen by slot is refused when another post of the channel
 * could own it: it was scheduled within the release window before that
 * message. Otherwise a lost post A and a same-text post B scheduled seconds
 * later would let A take B's message (and delete it with `deleteAt`) before
 * B has been reconciled.
 */
export async function unclaimedMatch<
  T extends {
    messageIds: string[];
    bySlot?: true;
    matchedMessage: { date: string | null };
  },
>(
  prisma: PrismaService,
  post: { id: string; telegramChannelId: string },
  match: T | null,
): Promise<T | null> {
  if (!match?.bySlot || match.matchedMessage.date === null) return match;
  const publishedAt = new Date(match.matchedMessage.date).getTime();
  const rival = await prisma.telegramManagedPost.findFirst({
    where: {
      telegramChannelId: post.telegramChannelId,
      id: { not: post.id },
      status: { not: 'DRAFT' },
      scheduledAt: {
        gte: new Date(publishedAt - OWN_SLOT_LATE_MS),
        lte: new Date(publishedAt + OWN_SLOT_EARLY_MS),
      },
    },
    select: { id: true },
  });
  return rival ? null : match;
}
