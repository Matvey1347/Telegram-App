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
): T | null {
  const byPublishedMessage = new Map<string, T>();
  for (const match of matches) {
    const current = byPublishedMessage.get(match.matchedMessage.id);
    if (!current || match.messageIds.length < current.messageIds.length) {
      byPublishedMessage.set(match.matchedMessage.id, match);
    }
  }
  const unique = [...byPublishedMessage.values()];
  const isUnavailable = ({ messageIds }: T) =>
    messageIds.some((id) => id === NO_MESSAGE_ID || claimed.has(id));
  if (unique.length <= 1)
    return unique[0] && !isUnavailable(unique[0]) ? unique[0] : null;
  if (!ownSlot || !scheduledAt) return null;
  const slotAt = scheduledAt.getTime();
  const atOwnSlot = unique.filter((candidate) => {
    const { matchedMessage } = candidate;
    if (isUnavailable(candidate)) return false;
    if (matchedMessage.date === null) return false;
    const delay = new Date(matchedMessage.date).getTime() - slotAt;
    return delay >= -OWN_SLOT_EARLY_MS && delay <= OWN_SLOT_LATE_MS;
  });
  return atOwnSlot.length === 1 ? atOwnSlot[0] : null;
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
                status: { not: TelegramManagedPostStatus.DRAFT },
                OR: [
                  { telegramMessageIds: { isEmpty: true } },
                  { telegramMessageIds: { equals: [NO_MESSAGE_ID] } },
                ],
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
 * A same-text post without a real message ID may own a candidate within its
 * release window. Even a single content match is unsafe in that case, since
 * linking it could let the wrong post's `deleteAt` remove it.
 */
export function unclaimedMatch<T extends IdentityMatch>(
  peers: ReadonlyMap<string, ChannelPeer>,
  post: { id: string; text: string | null },
  match: T | null,
  normalize: (text: string) => string,
): T | null {
  if (!match || match.matchedMessage.date === null) return match;
  const publishedAt = new Date(match.matchedMessage.date).getTime();
  let expected: string | undefined;
  for (const peer of peers.values()) {
    if (peer.id === post.id || !peer.scheduledAt) continue;
    if (
      peer.status === TelegramManagedPostStatus.DRAFT ||
      peer.telegramMessageIds.some((id) => id !== NO_MESSAGE_ID)
    ) {
      continue;
    }
    const delay = publishedAt - peer.scheduledAt.getTime();
    if (delay < -OWN_SLOT_EARLY_MS || delay > OWN_SLOT_LATE_MS) continue;
    expected ??= normalize(post.text ?? '');
    if (normalize(peer.text ?? '') === expected) return null;
  }
  return match;
}
