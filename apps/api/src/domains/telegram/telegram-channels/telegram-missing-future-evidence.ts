import { Logger } from '@nestjs/common';
import type { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { telegramReadFailureClass } from '@api/telegram/shared/mtproto/telegram-read-failure-class';
import { StructuredHttpException } from '../../../common/http/structured-http-error';
import { telegramPostsConflict } from './telegram-posts.errors';

type Connection = Parameters<TelegramMtprotoClient['getScheduledHistory']>[0];

/** Fail closed: the queue must be read before the history, by the original sender. */
export async function readMissingFutureEvidence(
  mtproto: TelegramMtprotoClient,
  connection: Connection,
  expected: {
    senderTelegramUserId: string;
    scheduledIds: string[];
    createdAt: Date;
    scheduledAt: Date;
  },
) {
  const refuse = () =>
    telegramPostsConflict(
      'TELEGRAM_POST_MISSING_UNPROVEN',
      'Telegram absence could not be established.',
    );
  if (
    !expected.senderTelegramUserId ||
    !expected.scheduledIds.length ||
    expected.scheduledIds.some(
      (id) => !/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)),
    ) ||
    !Number.isFinite(+expected.createdAt) ||
    +expected.createdAt > Date.now() ||
    !Number.isFinite(+expected.scheduledAt) ||
    Date.now() >= +expected.scheduledAt - 15_000
  )
    throw refuse();
  try {
    const queue = await mtproto.getScheduledHistory({
      ...connection,
      expectedTelegramUserId: expected.senderTelegramUserId,
      requirePostingAccess: true,
    });
    if (!Array.isArray(queue)) throw refuse();
    const exact = await mtproto.getScheduledMessagesByIds({
      ...connection,
      messageIds: expected.scheduledIds,
      requireCompleteResponse: true,
    });
    if (!Array.isArray(exact) || exact.length) throw refuse();
    const history = await mtproto.getManagedPostMessages({
      ...connection,
      scheduledQueueSender: expected.senderTelegramUserId,
      publishedMessageIds: [],
      scheduledMessageIds: expected.scheduledIds,
      recentPublishedFrom: expected.createdAt,
    });
    if (
      !Array.isArray(history.scheduledQueue) ||
      !history.scheduledLookupComplete ||
      !history.recentPublishedComplete ||
      !Array.isArray(history.scheduled) ||
      history.scheduled.length ||
      !Array.isArray(history.recentPublished) ||
      Date.now() >= +expected.scheduledAt - 15_000
    )
      throw refuse();
    const queued = [...queue, ...history.scheduledQueue];
    const valid = (message: { id: string; date: string | null }) =>
      /^[1-9]\d*$/.test(message.id) &&
      Number.isSafeInteger(Number(message.id)) &&
      Boolean(message.date) &&
      Number.isFinite(Date.parse(message.date!));
    if (
      queued.some(
        (message) =>
          !valid(message) || expected.scheduledIds.includes(message.id),
      ) ||
      history.recentPublished.some(
        (message) =>
          !valid(message) || expected.scheduledIds.includes(message.id),
      )
    )
      throw refuse();
    // The database must attribute every remaining ID inside the write transaction.
    const publishedMessages = history.recentPublished.filter(
      (message) => message.isService !== true,
    );
    if (
      new Set(publishedMessages.map(({ id }) => id)).size !==
      publishedMessages.length
    )
      throw refuse();
    return {
      queuedIds: [...new Set(queued.map(({ id }) => id))],
      publishedIds: publishedMessages.map(({ id }) => id),
      publishedMessages,
    };
  } catch (error) {
    if (error instanceof StructuredHttpException) throw error;
    Logger.warn(
      `Missing schedule evidence read failed: ${telegramReadFailureClass(error)}`,
      'TelegramMissingFutureRecovery',
    );
    throw refuse();
  }
}
