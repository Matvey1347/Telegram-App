import type { Prisma } from '@prisma/client';
import {
  FOLDER_NATIVE_CANCEL_PREFIX,
  matchesNativeCancellationPublicationProof,
  nativeCancellationEvidenceSelect,
} from '../../telegram/telegram-channels/telegram-managed-post-native-cancellation-proof';

export const MUTUAL_PROMOTION_CANCELLATION_VERIFICATION =
  'Telegram cancellation requires verification';

export const managedPostEvidence = {
  status: true,
  scheduleMode: true,
  scheduledAt: true,
  telegramScheduledMessageIds: true,
  telegramMessageIds: true,
  telegramRemoteStatus: true,
  deliveryClaimOwner: true,
  deliveryClaimExpiresAt: true,
  deliveryNextAttemptAt: true,
  scheduleAdmission: { select: { postId: true } },
  nativeRecovery: { select: { status: true, newMessageIds: true } },
} as const satisfies Prisma.TelegramManagedPostSelect;

export const managedPostCleanupEvidence = {
  ...managedPostEvidence,
  id: true,
  workspaceId: true,
  telegramChannelId: true,
  sourceId: true,
  nativeTelegramUserId: true,
  nativeCancellationEvidence: { select: nativeCancellationEvidenceSelect },
  mutualPromotionDelivery: {
    select: { folderPost: { select: { scheduledAt: true } } },
  },
  telegramIdVerificationStatus: true,
  nativeTelegramChatId: true,
  telegramChannel: { select: { telegramChatId: true } },
  sendOperations: {
    where: { status: { in: ['STARTED', 'UNKNOWN', 'ACKED'] } },
    select: { status: true, messageIds: true },
  },
} as const satisfies Prisma.TelegramManagedPostSelect;

type ManagedPostEvidence = Prisma.TelegramManagedPostGetPayload<{
  select: typeof managedPostEvidence;
}>;

type ManagedPostCleanupEvidence = Prisma.TelegramManagedPostGetPayload<{
  select: typeof managedPostCleanupEvidence;
}>;

export function hasLiveDeliveryClaim(post: ManagedPostEvidence, now: Date) {
  return Boolean(
    post.deliveryClaimExpiresAt && post.deliveryClaimExpiresAt > now,
  );
}

export function hasPendingNativeClaim(post: ManagedPostEvidence) {
  const nativeCancellation =
    post.deliveryClaimOwner?.startsWith('native-cancel') &&
    !(
      post.deliveryClaimOwner.startsWith('native-cancel-acked:') &&
      post.telegramRemoteStatus === 'AUTO_DELETED'
    );
  return Boolean(
    nativeCancellation || post.deliveryClaimOwner?.startsWith('reschedule:'),
  );
}

export function hasPendingNativeRecovery(post: ManagedPostEvidence) {
  const recovery = post.nativeRecovery;
  if (!recovery || recovery.status === 'REJECTED') return false;
  return (
    recovery.status !== 'ACKED' ||
    (post.telegramRemoteStatus !== 'AUTO_DELETED' &&
      (!recovery.newMessageIds.length ||
        recovery.newMessageIds.some(
          (id) =>
            !post.telegramScheduledMessageIds.includes(id) &&
            !post.telegramMessageIds.includes(id),
        )))
  );
}

export function hasNativeEvidence(post: ManagedPostEvidence) {
  return (
    post.scheduleMode === 'TELEGRAM_NATIVE' ||
    Boolean(post.telegramScheduledMessageIds?.length) ||
    post.telegramRemoteStatus === 'SCHEDULED' ||
    (post.scheduleMode !== 'LOCAL' && post.telegramRemoteStatus === 'UNKNOWN')
  );
}

export function hasProjectedNativeSchedule(post: ManagedPostEvidence) {
  return (
    post.scheduleMode === 'TELEGRAM_NATIVE' &&
    post.telegramRemoteStatus === 'SCHEDULED' &&
    Boolean(post.telegramScheduledMessageIds?.length)
  );
}

export function cleanupDisposition(
  post: ManagedPostCleanupEvidence | null,
  now: Date,
) {
  if (!post) return 'SKIP';
  if (hasLiveDeliveryClaim(post, now)) return 'WAIT';
  // A due schedule may publish while its cancellation was uncertain. Only
  // the canonical verified published identity authorizes deleting that
  // publication, never guessing or repeating its native cancellation.
  if (
    post.deliveryClaimOwner?.startsWith(FOLDER_NATIVE_CANCEL_PREFIX) &&
    !post.scheduleAdmission &&
    (!post.nativeRecovery ||
      ['ACKED', 'REJECTED'].includes(post.nativeRecovery.status)) &&
    !post.sendOperations?.length &&
    post.status === 'PUBLISHED' &&
    post.telegramRemoteStatus === 'PUBLISHED' &&
    post.telegramIdVerificationStatus === 'VERIFIED' &&
    post.telegramMessageIds?.length &&
    !post.telegramScheduledMessageIds?.length &&
    post.nativeTelegramChatId &&
    post.telegramChannel?.telegramChatId === post.nativeTelegramChatId &&
    matchesNativeCancellationPublicationProof(post)
  )
    return 'DELETE';
  if (
    !post.scheduleAdmission &&
    !hasPendingNativeRecovery(post) &&
    post.deliveryClaimOwner?.startsWith(FOLDER_NATIVE_CANCEL_PREFIX) &&
    hasProjectedNativeSchedule(post) &&
    post.scheduledAt &&
    post.scheduledAt > now
  )
    return 'DELETE';
  if (
    hasPendingNativeClaim(post) ||
    post.scheduleAdmission ||
    hasPendingNativeRecovery(post) ||
    post.telegramRemoteStatus === 'UNKNOWN' ||
    post.sendOperations?.some(
      (send) =>
        send.status !== 'ACKED' ||
        (post.telegramRemoteStatus !== 'AUTO_DELETED' &&
          (!send.messageIds.length ||
            send.messageIds.some(
              (id) => !post.telegramMessageIds.includes(id),
            ))),
    )
  ) {
    return 'CHECK';
  }
  if (
    post.telegramMessageIds?.length ||
    post.telegramRemoteStatus === 'AUTO_DELETED' ||
    (hasProjectedNativeSchedule(post) &&
      post.scheduledAt &&
      post.scheduledAt > now)
  ) {
    return 'DELETE';
  }
  return hasNativeEvidence(post) ||
    post.status === 'PUBLISHED' ||
    post.telegramRemoteStatus === 'PUBLISHED'
    ? 'CHECK'
    : 'SKIP';
}
