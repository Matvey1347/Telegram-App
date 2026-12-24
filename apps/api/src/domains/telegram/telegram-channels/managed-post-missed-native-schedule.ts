import type { TelegramManagedPost } from '@prisma/client';
import { normalizeTelegramPostMediaItems } from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import { normalizeManagedPostMarkup } from './telegram-managed-post-identity-text';
import {
  couldBeCaptionlessAlbumItem,
  NATIVE_SCHEDULE_MISSING,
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

/** The whole scheduled queue of one account, or null when it cannot be read. */
export type LoadSenderQueue = (
  sourceId: string,
) => Promise<Array<{ id: string }> | null>;

/**
 * Finalize only after a bounded history read and the original sender's ID lookup.
 * Each account sees only its own queue, so when another account read the
 * channel, the sender's queue is asked for last, once everything else agrees.
 */
export async function markMissedNativeSchedule(
  prisma: PrismaService,
  post: TelegramManagedPost,
  remote: Partial<NativeScheduleEvidence>,
  checkedAt: Date,
  loadSenderQueue?: LoadSenderQueue,
) {
  const sameSender = post.sourceId === remote.senderId;
  if (
    post.status !== 'SCHEDULED' ||
    (post.scheduleMode !== 'TELEGRAM_NATIVE' && post.scheduleMode !== null) ||
    post.sourceType !== 'MTPROTO' ||
    !post.sourceId ||
    !remote.senderId ||
    !post.scheduledAt ||
    !post.telegramScheduledMessageIds.length ||
    (sameSender ? !remote.scheduledLookupComplete : !loadSenderQueue) ||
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

  const queue = sameSender
    ? remote.scheduled
    : await loadSenderQueue!(post.sourceId);
  const scheduledIds = new Set(post.telegramScheduledMessageIds);
  if (!queue || queue.some(({ id }) => scheduledIds.has(id))) return false;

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
