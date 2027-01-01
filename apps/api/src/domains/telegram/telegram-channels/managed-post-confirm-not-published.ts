import type { Prisma } from '@prisma/client';
import {
  sendChecksStopped,
  UNCERTAIN_SEND_STATUSES,
} from './managed-post-unknown-check';
import {
  managedPostNotFound,
  telegramPostsConflict,
} from './telegram-posts.errors';
import type { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';

const CONFIRMED_ABSENT_MESSAGE =
  'The post is not in the channel, as a person confirmed. Publish it by hand';

/**
 * A person looked into the channel and the post is not there. Taken only after
 * the automatic checks ended, and only while nothing proves a delivery. The
 * send becomes a definite refusal, so the post can be replaced, deleted or
 * published by hand, and no automatic delivery sends it again.
 */
export async function confirmNotPublished(
  tx: Prisma.TransactionClient,
  revisions: TelegramManagedPostRevisionStore,
  scope: { id: string; workspaceId: string; telegramChannelId: string },
  userId: string,
) {
  const post = await tx.telegramManagedPost.findFirst({
    where: scope,
    include: {
      sendOperations: {
        select: { status: true, startedAt: true, createdAt: true },
      },
      nativeRecovery: { select: { status: true } },
      mutualPromotionDelivery: { select: { stoppedAt: true } },
    },
  });
  if (!post) throw managedPostNotFound();
  const { sendOperations, nativeRecovery, mutualPromotionDelivery, ...row } =
    post;
  const changed = () =>
    telegramPostsConflict(
      'TELEGRAM_POST_RECOVERY_CHANGED',
      'The post is busy, changed or already has Telegram evidence. Refresh it and try again.',
    );
  if (
    post.telegramMessageIds.length ||
    sendOperations.some(({ status }) => status === 'ACKED') ||
    !sendOperations.some(({ status }) =>
      UNCERTAIN_SEND_STATUSES.includes(status),
    )
  )
    throw changed();
  if (!sendChecksStopped(post))
    throw telegramPostsConflict(
      'TELEGRAM_POST_SEND_UNCONFIRMED',
      'Telegram is still being checked for this post. Try again in a few minutes.',
    );
  await revisions.createManagedPostRevision(
    tx,
    row,
    'before_confirm_not_published',
    userId,
  );
  const { count } = await tx.telegramManagedPost.updateMany({
    where: {
      ...scope,
      status: row.status,
      updatedAt: row.updatedAt,
      deliveryClaimOwner: null,
      deliveryNextAttemptAt: row.deliveryNextAttemptAt,
    },
    data: {
      telegramRemoteStatus: 'NONE',
      lastError: null,
      deliveryNextAttemptAt: null,
    },
  });
  if (count !== 1) throw changed();
  await tx.telegramManagedPostSendOperation.updateMany({
    where: { postId: row.id, status: { in: UNCERTAIN_SEND_STATUSES } },
    data: { status: 'BLOCKED', retryAt: null },
  });
  // A publication by hand clears the journal before it sends, so the journal
  // alone would not keep the folder VP from sending this post by itself.
  await tx.mutualPromotionPostDelivery.updateMany({
    where: {
      managedPostId: row.id,
      status: { in: ['PENDING', 'PUBLISHING', 'FAILED'] },
    },
    data: {
      status: 'FAILED',
      stoppedAt: new Date(),
      lastError: CONFIRMED_ABSENT_MESSAGE,
    },
  });
}
