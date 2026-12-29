import { ConflictException } from '@nestjs/common';
import type { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { normalizeManagedPostMarkup } from './telegram-managed-post-identity-text';
import { nativePostContentMatch } from './telegram-managed-post-rescheduler-repair';

type Connection = Parameters<TelegramMtprotoClient['getScheduledHistory']>[0];

/** Fail closed: the queue must be read before the history, by the original sender. */
export async function readMissingFutureEvidence(
  mtproto: TelegramMtprotoClient,
  connection: Connection,
  expected: {
    senderTelegramUserId: string;
    scheduledIds: string[];
    text: string;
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
    !expected.text.trim() ||
    !Number.isFinite(+expected.createdAt) ||
    +expected.createdAt > Date.now() ||
    !Number.isFinite(+expected.scheduledAt) ||
    Date.now() >= +expected.scheduledAt - 15_000
  )
    throw refuse();
  try {
    const text = normalizeManagedPostMarkup(expected.text);
    if (!text) throw refuse();
    const similar = nativePostContentMatch(text);
    const matches = (message: { text: string; hasMedia: boolean }) =>
      (message.hasMedia && !message.text) || similar(message);
    const queue = await mtproto.getScheduledHistory({
      ...connection,
      expectedTelegramUserId: expected.senderTelegramUserId,
      requirePostingAccess: true,
    });
    if (
      queue.some(
        (message) =>
          expected.scheduledIds.includes(message.id) || matches(message),
      )
    )
      throw refuse();
    const exact = await mtproto.getScheduledMessagesByIds({
      ...connection,
      messageIds: expected.scheduledIds,
      requireCompleteResponse: true,
    });
    if (exact.length) throw refuse();
    const history = await mtproto.getManagedPostMessages({
      ...connection,
      scheduledQueueSender: expected.senderTelegramUserId,
      publishedMessageIds: [],
      scheduledMessageIds: expected.scheduledIds,
      recentPublishedFrom: expected.createdAt,
    });
    if (
      !history.scheduledQueue ||
      history.scheduledQueue.some(
        (message) =>
          expected.scheduledIds.includes(message.id) || matches(message),
      ) ||
      !history.scheduledLookupComplete ||
      !history.recentPublishedComplete ||
      history.scheduled.length ||
      history.recentPublished.some(matches) ||
      Date.now() >= +expected.scheduledAt - 15_000
    )
      throw refuse();
  } catch {
    throw refuse();
  }
}
