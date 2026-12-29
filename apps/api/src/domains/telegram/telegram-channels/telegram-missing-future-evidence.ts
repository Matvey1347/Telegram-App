import { ConflictException } from '@nestjs/common';
import type { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';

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
    new ConflictException('Telegram absence could not be established.');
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
    // A changed or moved message can have different content and an ID we have
    // never recorded. Until it can be attributed, it is not proof of absence.
    if (!Array.isArray(queue) || queue.length) throw refuse();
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
      history.scheduledQueue.length ||
      !history.scheduledLookupComplete ||
      !history.recentPublishedComplete ||
      !Array.isArray(history.scheduled) ||
      history.scheduled.length ||
      !Array.isArray(history.recentPublished) ||
      history.recentPublished.length ||
      Date.now() >= +expected.scheduledAt - 15_000
    )
      throw refuse();
  } catch {
    throw refuse();
  }
}
