import type { TelegramManagedPostStatus } from '@prisma/client';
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
/** Statuses of a post that can still be released by Telegram. */
const RIVAL_STATUSES: TelegramManagedPostStatus[] = ['SCHEDULED', 'PUBLISHING'];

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
  const isClaimed = ({ messageIds }: T) =>
    messageIds.some((id) => claimed.has(id));
  // The only content match is not safe either when another post already holds
  // it: two same-text posts would otherwise share one message.
  if (unique.length <= 1)
    return unique[0] && !isClaimed(unique[0]) ? unique[0] : null;
  if (!ownSlot || !scheduledAt) return null;
  const slotAt = scheduledAt.getTime();
  const atOwnSlot = unique.filter((candidate) => {
    const { matchedMessage } = candidate;
    // A claimed message is no candidate, so it cannot keep this post ambiguous.
    if (isClaimed(candidate)) return false;
    if (matchedMessage.date === null) return false;
    const delay = new Date(matchedMessage.date).getTime() - slotAt;
    return delay >= -OWN_SLOT_EARLY_MS && delay <= OWN_SLOT_LATE_MS;
  });
  return atOwnSlot.length === 1 ? { ...atOwnSlot[0], bySlot: true } : null;
}

/** The few fields of another post of the channel that identity checks need. */
export type ChannelPeer = {
  id: string;
  text: string | null;
  status: string;
  scheduledAt: Date | null;
  telegramMessageIds: string[];
};

/**
 * One query per channel: the posts holding any of the remote messages, plus
 * the not yet reconciled ones scheduled inside the release window of those
 * messages. Reconciliation then decides in memory, without a query per post.
 */
export async function loadChannelPeers(
  prisma: PrismaService,
  telegramChannelId: string,
  messages: Array<{ id: string; date: string | null }>,
): Promise<Map<string, ChannelPeer>> {
  if (!messages.length) return new Map();
  const times = messages
    .map(({ date }) => (date ? new Date(date).getTime() : NaN))
    .filter(Number.isFinite);
  const rows = await prisma.telegramManagedPost.findMany({
    where: {
      telegramChannelId,
      OR: [
        { telegramMessageIds: { hasSome: messages.map(({ id }) => id) } },
        ...(times.length
          ? [
              {
                status: { in: RIVAL_STATUSES },
                scheduledAt: {
                  gte: new Date(Math.min(...times) - OWN_SLOT_LATE_MS),
                  lte: new Date(Math.max(...times) + OWN_SLOT_EARLY_MS),
                },
              },
            ]
          : []),
      ],
    },
    select: {
      id: true,
      text: true,
      status: true,
      scheduledAt: true,
      telegramMessageIds: true,
    },
  });
  return new Map(rows.map((row) => [row.id, row]));
}

/**
 * Placeholder written when Telegram returned no real message ID; it identifies
 * nothing and must neither claim a message nor count as holding one.
 */
const NO_MESSAGE_ID = '0';
const realMessageIds = (ids: string[]) =>
  ids.filter((id) => id !== NO_MESSAGE_ID);

/** Message IDs that already identify a post other than `selfId`. */
export function claimedMessageIds(
  peers: ReadonlyMap<string, ChannelPeer>,
  selfId: string,
): Set<string> {
  const claimed = new Set<string>();
  for (const peer of peers.values()) {
    if (peer.id !== selfId) {
      realMessageIds(peer.telegramMessageIds).forEach((id) => claimed.add(id));
    }
  }
  return claimed;
}

/**
 * A publication chosen by slot is refused when a not yet reconciled post of
 * the channel with the same visible text was scheduled within the release
 * window before that message: it may own it, and a wrong link would make
 * `deleteAt` remove its message. Other texts, drafts, failed posts and posts
 * that already hold a message do not block. A rival without `scheduledAt`
 * cannot be placed in time and is not detected.
 */
export function unclaimedMatch<
  T extends {
    messageIds: string[];
    bySlot?: true;
    matchedMessage: { date: string | null };
  },
>(
  peers: ReadonlyMap<string, ChannelPeer>,
  post: { id: string; text: string | null },
  match: T | null,
  normalize: (text: string) => string,
): T | null {
  if (!match?.bySlot || match.matchedMessage.date === null) return match;
  const publishedAt = new Date(match.matchedMessage.date).getTime();
  const expected = normalize(post.text ?? '');
  for (const peer of peers.values()) {
    if (peer.id === post.id || !peer.scheduledAt) continue;
    if (
      realMessageIds(peer.telegramMessageIds).length ||
      !RIVAL_STATUSES.includes(peer.status as TelegramManagedPostStatus)
    ) {
      continue;
    }
    const delay = publishedAt - peer.scheduledAt.getTime();
    if (delay < -OWN_SLOT_EARLY_MS || delay > OWN_SLOT_LATE_MS) continue;
    if (normalize(peer.text ?? '') === expected) return null;
  }
  return match;
}
