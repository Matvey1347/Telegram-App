import { TelegramManagedPostStatus } from '@prisma/client';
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
const NO_MESSAGE_ID = '0';

/**
 * Picks the one publication that identifies a post among content matches.
 * Several matches are ambiguous and never guessed. Only when `ownSlot` is set
 * by reconciliation or a verification button can the post's own slot resolve
 * multiple content matches.
 */
export function selectPublishedIdentityMatch<T extends IdentityMatch>(
  matches: T[],
  scheduledAt: Date | null,
  ownSlot: boolean,
  claimed: ReadonlySet<string> = new Set(),
): (T & { bySlot?: true }) | null {
  const byPublishedMessage = new Map<string, T>();
  const contentMessageIds = new Set<string>();
  for (const match of matches) {
    if (match.messageIds.includes(NO_MESSAGE_ID)) continue;
    contentMessageIds.add(match.matchedMessage.id);
    if (match.messageIds.some((id) => claimed.has(id))) continue;
    const current = byPublishedMessage.get(match.matchedMessage.id);
    if (!current || match.messageIds.length < current.messageIds.length) {
      byPublishedMessage.set(match.matchedMessage.id, match);
    }
  }
  const unique = [...byPublishedMessage.values()];
  if (!unique.length) return null;
  // Keep the slot requirement if the history had another content match,
  // even when that message is already claimed.
  if (contentMessageIds.size === 1) return unique[0];
  if (!ownSlot || !scheduledAt) return null;
  const slotAt = scheduledAt.getTime();
  const atOwnSlot = unique.filter(({ matchedMessage }) => {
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
  telegramRemoteStatus?: string;
  lastTelegramSyncedAt?: Date | null;
};

/**
 * One query per channel: the posts holding any of the remote messages, plus
 * the non-draft posts scheduled inside the release window of those messages.
 * Reconciliation then decides in memory, without a query per post.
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
                status: { not: TelegramManagedPostStatus.DRAFT },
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
      telegramRemoteStatus: true,
      lastTelegramSyncedAt: true,
    },
  });
  return new Map(rows.map((row) => [row.id, row]));
}

/**
 * Another post of the channel that holds one of these messages. One Telegram
 * message has one owner card, so a post found by its content never takes it.
 * Receipts of our own sends are not checked: nothing may delay publication.
 */
export async function messageHolder(
  posts: Pick<PrismaService['telegramManagedPost'], 'findFirst'>,
  telegramChannelId: string,
  postId: string,
  messageIds: string[],
): Promise<{ id: string } | null> {
  const ids = messageIds.filter((id) => id !== NO_MESSAGE_ID);
  if (!ids.length) return null;
  return posts.findFirst({
    where: {
      telegramChannelId,
      id: { not: postId },
      telegramMessageIds: { hasSome: ids },
    },
    select: { id: true },
  });
}

/** Message IDs that already identify a post other than `selfId`. */
export function claimedMessageIds(
  peers: ReadonlyMap<string, ChannelPeer>,
  selfId: string,
): Set<string> {
  const claimed = new Set<string>();
  for (const peer of peers.values()) {
    if (peer.id === selfId) continue;
    for (const id of peer.telegramMessageIds) {
      if (id !== NO_MESSAGE_ID) claimed.add(id);
    }
  }
  return claimed;
}

/**
 * A slot tie-breaker requires a clear release window. A single content match
 * can also belong to a same-text peer that has yet to get a real message ID.
 */
export function unclaimedMatch<T extends IdentityMatch & { bySlot?: true }>(
  peers: ReadonlyMap<string, ChannelPeer>,
  post: { id: string; text: string | null },
  match: T | null,
  normalize: (text: string) => string,
): T | null {
  if (!match || match.matchedMessage.date === null) return match;
  const publishedAt = new Date(match.matchedMessage.date).getTime();
  let expected: string | undefined;
  for (const peer of peers.values()) {
    if (
      peer.id === post.id ||
      !peer.scheduledAt ||
      peer.status === TelegramManagedPostStatus.DRAFT ||
      (peer.telegramRemoteStatus === 'AUTO_DELETED' &&
        peer.lastTelegramSyncedAt &&
        peer.lastTelegramSyncedAt < peer.scheduledAt)
    ) {
      continue;
    }
    const delay = publishedAt - peer.scheduledAt.getTime();
    if (delay < -OWN_SLOT_EARLY_MS || delay > OWN_SLOT_LATE_MS) continue;
    if (match.bySlot) return null;
    if (peer.telegramMessageIds.some((id) => id !== NO_MESSAGE_ID)) continue;
    expected ??= normalize(post.text ?? '');
    if (normalize(peer.text ?? '') === expected) return null;
  }
  return match;
}
