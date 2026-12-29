import type { Prisma, TelegramManagedPost } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  normalizeManagedPostMarkup,
  normalizeTelegramPlainText,
} from './telegram-managed-post-identity-text';
import {
  NATIVE_SCHEDULE_MISSING_GRACE_MS,
  ordinaryScheduledPostWhere,
} from './telegram-managed-post-rescheduler-repair';

/** A message further from the slot is not taken for this post. */
const LINK_MARGIN_MS = 6 * 60 * 60_000;

/**
 * An overdue native schedule that Telegram no longer holds and that nothing has
 * tried to send. Reconciliation leaves it scheduled when several posts share one
 * text, so a person has to name the message. A post with an auto-delete timer
 * is left out: once published it would remove its message from the channel.
 */
export function missedNativeScheduleWhere(
  post: Pick<
    TelegramManagedPost,
    | 'id'
    | 'workspaceId'
    | 'telegramChannelId'
    | 'scheduledAt'
    | 'text'
    | 'telegramScheduledMessageIds'
  >,
  now = new Date(),
) {
  return {
    ...ordinaryScheduledPostWhere(post.workspaceId, post.telegramChannelId),
    id: post.id,
    text: post.text,
    origin: 'SYSTEM',
    scheduleMode: 'TELEGRAM_NATIVE',
    sourceType: 'MTPROTO',
    telegramRemoteStatus: 'MISSING',
    AND: [
      { scheduledAt: post.scheduledAt },
      {
        scheduledAt: {
          lte: new Date(now.getTime() - NATIVE_SCHEDULE_MISSING_GRACE_MS),
        },
      },
    ],
    telegramScheduledMessageIds: { equals: post.telegramScheduledMessageIds },
    telegramMessageIds: { isEmpty: true },
    publishedAt: null,
    deleteAfterHours: null,
    deleteAt: null,
    scheduleTargetAt: null,
    deliveryClaimOwner: null,
    deliveryAttemptCount: 0,
    sendOperations: { none: {} },
  } satisfies Prisma.TelegramManagedPostWhereInput;
}

/** Direct and own-channel promotions hold their posts in JSON, not in a relation. */
async function belongsToPromotionPlan(
  prisma: PrismaService,
  { id: managedPostId, workspaceId }: TelegramManagedPost,
) {
  const where = {
    workspaceId,
    placementPostIds: { array_contains: [{ managedPostId }] },
  };
  const [plans, pending] = await Promise.all([
    prisma.crossPromotionPlan.count({ where }),
    prisma.crossPromotionPendingPlacement.count({ where }),
  ]);
  return plans + pending > 0;
}

/** When the named message really is this missed post, the moment it went out; otherwise null. */
export async function missedNativePublicationDate(
  prisma: PrismaService,
  post: TelegramManagedPost,
  messageId: string,
) {
  if (!post.scheduledAt) return null;
  const [missed, promoted, message] = await Promise.all([
    prisma.telegramManagedPost.count({
      where: missedNativeScheduleWhere(post),
    }),
    belongsToPromotionPlan(prisma, post),
    prisma.telegramPost.findFirst({
      where: {
        workspaceId: post.workspaceId,
        telegramChannelId: post.telegramChannelId,
        telegramMessageId: messageId,
      },
      select: { text: true, hasMedia: true, postDate: true },
    }),
  ]);
  if (missed !== 1 || promoted || !message) return null;
  const offset = Math.abs(
    message.postDate.getTime() - post.scheduledAt.getTime(),
  );
  // The match that forbids a repeated send accepts a fragment; this one permits.
  const expected = normalizeManagedPostMarkup(post.text ?? '');
  const sameContent =
    normalizeTelegramPlainText(message.text ?? '') === expected &&
    (Boolean(expected) || message.hasMedia);
  return offset <= LINK_MARGIN_MS && sameContent ? message.postDate : null;
}
