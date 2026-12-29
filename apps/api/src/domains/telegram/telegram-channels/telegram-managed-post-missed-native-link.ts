import type { Prisma, TelegramManagedPost } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { normalizeManagedPostMarkup } from './telegram-managed-post-identity-text';
import {
  NATIVE_SCHEDULE_MISSING_GRACE_MS,
  nativePostContentMatch,
  ordinaryScheduledPostWhere,
} from './telegram-managed-post-rescheduler-repair';

/** A message further from the slot is not taken for this post. */
const LINK_MARGIN_MS = 6 * 60 * 60_000;

/**
 * An overdue native schedule that Telegram no longer holds and that nothing has
 * tried to send. Reconciliation leaves it scheduled when several posts share one
 * text, so a person has to name the message.
 */
export function missedNativeScheduleWhere(
  post: Pick<
    TelegramManagedPost,
    | 'id'
    | 'workspaceId'
    | 'telegramChannelId'
    | 'scheduledAt'
    | 'telegramScheduledMessageIds'
  >,
  now = new Date(),
) {
  return {
    ...ordinaryScheduledPostWhere(post.workspaceId, post.telegramChannelId),
    id: post.id,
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
    scheduleTargetAt: null,
    deliveryClaimOwner: null,
    deliveryAttemptCount: 0,
    sendOperations: { none: {} },
  } satisfies Prisma.TelegramManagedPostWhereInput;
}

/** When the named message really is this missed post, the moment it went out; otherwise null. */
export async function missedNativePublicationDate(
  prisma: PrismaService,
  post: TelegramManagedPost,
  messageId: string,
) {
  if (!post.scheduledAt) return null;
  const [missed, message] = await Promise.all([
    prisma.telegramManagedPost.count({
      where: missedNativeScheduleWhere(post),
    }),
    prisma.telegramPost.findFirst({
      where: {
        workspaceId: post.workspaceId,
        telegramChannelId: post.telegramChannelId,
        telegramMessageId: messageId,
      },
      select: { text: true, hasMedia: true, postDate: true },
    }),
  ]);
  if (missed !== 1 || !message) return null;
  const offset = Math.abs(
    message.postDate.getTime() - post.scheduledAt.getTime(),
  );
  const matches = nativePostContentMatch(
    normalizeManagedPostMarkup(post.text ?? ''),
  );
  return offset <= LINK_MARGIN_MS &&
    matches({ text: message.text ?? '', hasMedia: message.hasMedia })
    ? message.postDate
    : null;
}
