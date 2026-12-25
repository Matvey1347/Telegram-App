import type { TelegramManagedPost } from '@prisma/client';
import { normalizeTelegramPostMediaItems } from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import { normalizeManagedPostMarkup } from './telegram-managed-post-identity-text';
import {
  couldBeCaptionlessAlbumItem,
  NATIVE_SCHEDULE_MISSING,
  NATIVE_SCHEDULE_MISSING_GRACE_MS,
  nativePostContentMatch,
} from './telegram-managed-post-rescheduler-repair';

export { NATIVE_SCHEDULE_MISSING } from './telegram-managed-post-rescheduler-repair';

export type NativeScheduleEvidence = {
  senderId: string;
  scheduledLookupComplete: boolean;
  recentPublishedComplete: boolean;
  scheduled: Array<{ id: string }>;
  recentPublished: Array<{
    text: string;
    hasMedia: boolean;
    date: string | null;
  }>;
};

/**
 * What the channel published since the post was created and no other post owns;
 * null if the read is partial.
 */
export type LoadPublishedSince = () => Promise<Array<{
  id: string;
  text: string;
  hasMedia: boolean;
}> | null>;

export type SenderQueue = Array<{
  id: string;
  text: string;
  hasMedia: boolean;
}>;

/**
 * The scheduled queues of the accounts whose native posts are overdue, by
 * account; an unreadable queue is left out. Read them before the channel
 * history: a post leaves its queue only by going out, so whatever leaves
 * between the two reads is still seen in the history.
 */
export async function loadOverdueSenderQueues(
  posts: TelegramManagedPost[],
  now: Date,
  load: (sourceId: string) => Promise<SenderQueue>,
) {
  const senders = new Set(
    posts.flatMap((post) =>
      post.status === 'SCHEDULED' &&
      post.scheduleMode !== 'LOCAL' &&
      post.sourceType === 'MTPROTO' &&
      post.sourceId &&
      post.telegramScheduledMessageIds.length &&
      post.scheduledAt &&
      now.getTime() - post.scheduledAt.getTime() >=
        NATIVE_SCHEDULE_MISSING_GRACE_MS
        ? [post.sourceId]
        : [],
    ),
  );
  const queues = new Map<string, SenderQueue>();
  await Promise.all(
    [...senders].map(async (sourceId) => {
      const queue = await load(sourceId).catch(() => null);
      if (queue) queues.set(sourceId, queue);
    }),
  );
  return queues;
}

/**
 * Finalize only after a bounded history read and the original sender's queue.
 * Each account sees only its own queue: the ID lookup of the account that read
 * the channel says nothing about a post another account scheduled.
 */
export async function markMissedNativeSchedule(
  prisma: PrismaService,
  post: TelegramManagedPost,
  remote: Partial<NativeScheduleEvidence>,
  checkedAt: Date,
  evidence: {
    senderQueues?: ReadonlyMap<string, SenderQueue>;
    loadPublishedSince?: LoadPublishedSince;
  } = {},
) {
  const { senderQueues, loadPublishedSince } = evidence;
  const sameSender = post.sourceId === remote.senderId;
  if (
    post.status !== 'SCHEDULED' ||
    (post.scheduleMode !== 'TELEGRAM_NATIVE' && post.scheduleMode !== null) ||
    post.sourceType !== 'MTPROTO' ||
    !post.sourceId ||
    !remote.senderId ||
    !post.scheduledAt ||
    !post.telegramScheduledMessageIds.length ||
    (sameSender
      ? !remote.scheduledLookupComplete || !remote.scheduled
      : !senderQueues?.has(post.sourceId)) ||
    !remote.recentPublishedComplete ||
    !remote.recentPublished
  )
    return false;

  const scheduledAt = post.scheduledAt;
  const slot = scheduledAt.getTime();
  const margin = (post.origin === 'TELEGRAM' ? 24 : 6) * 60 * 60_000;
  const matchesContent = nativePostContentMatch(
    normalizeManagedPostMarkup(post.text ?? ''),
  );
  const hasMedia =
    normalizeTelegramPostMediaItems(post.mediaItems, post.imageUrls).length > 0;
  if (
    remote.recentPublished.some((message) => {
      const offset = message.date ? Date.parse(message.date) - slot : 0;
      // An album item can survive without its caption.
      if (hasMedia && couldBeCaptionlessAlbumItem(message, scheduledAt))
        return true;
      return Math.abs(offset) <= margin && matchesContent(message);
    })
  )
    return false;

  const queue = senderQueues?.get(post.sourceId) ?? [];
  const scheduledIds = new Set(post.telegramScheduledMessageIds);
  if (
    [...queue, ...(sameSender ? remote.scheduled! : [])].some(({ id }) =>
      scheduledIds.has(id),
    ) ||
    // Rescheduled in Telegram itself, the post waits there under another ID.
    queue.some(matchesContent)
  )
    return false;
  // Moved in Telegram itself, the post may have gone out far from its slot.
  const published = await loadPublishedSince?.();
  if (!published || published.some(matchesContent)) return false;

  const result = await prisma.telegramManagedPost.updateMany({
    where: {
      id: post.id,
      workspaceId: post.workspaceId,
      telegramChannelId: post.telegramChannelId,
      status: 'SCHEDULED',
      scheduledAt: post.scheduledAt,
      scheduleMode: post.scheduleMode,
      sourceId: post.sourceId,
      sourceType: post.sourceType,
      text: post.text,
      telegramLinkSource: 'AUTO',
      telegramScheduledMessageIds: { equals: post.telegramScheduledMessageIds },
      scheduleTargetAt: null,
      scheduleIntentRevision: post.scheduleIntentRevision,
      deliveryClaimOwner: null,
      deliveryAttemptCount: 0,
      publishedAt: null,
      telegramRemoteStatus: { not: 'PUBLISHED' },
      telegramMessageIds: { isEmpty: true },
      telegramMessageUrls: { isEmpty: true },
      sendOperations: { none: {} },
      adSalePlacements: { none: {} },
      mutualPromotionDelivery: { is: null },
      postBatchDelivery: { is: null },
      OR: [
        { nativeRecovery: { is: null } },
        { nativeRecovery: { is: { status: 'REJECTED' } } },
        {
          nativeRecovery: {
            is: {
              status: 'ACKED',
              sourceId: post.sourceId,
              scheduledAt: post.scheduledAt,
              newMessageIds: { equals: post.telegramScheduledMessageIds },
            },
          },
        },
      ],
    },
    data: {
      status: 'FAILED',
      lastError: NATIVE_SCHEDULE_MISSING,
      telegramRemoteStatus: 'MISSING',
      telegramIdVerificationStatus: 'MISSING',
      telegramIdLastCheckedAt: checkedAt,
      lastTelegramSyncedAt: checkedAt,
      lastTelegramSyncNote:
        'Original Telegram schedule is missing and no publication was found after its deadline.',
    },
  });
  return result.count === 1;
}
