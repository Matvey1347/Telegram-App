import { ConflictException, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { normalizeTelegramPostMediaItems } from '@telegram-system/shared';
import { normalizeTelegramPostButtonRows } from '@api/telegram/shared/markup/telegram-inline-keyboard';
import type { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { downloadTelegramPublishImage } from '@api/telegram/shared/mtproto/telegram-mtproto-publish-image';
import type { TelegramChannelAccessService } from './telegram-channel-access.service';
import {
  normalizeManagedPostMarkup,
  normalizeTelegramPlainText,
} from './telegram-managed-post-identity-text';
import { nativePostContentMatch } from './telegram-managed-post-rescheduler-repair';
import { publishedPhotoMatches } from './telegram-published-photo-match';

type Connection = ReturnType<
  TelegramChannelAccessService['accountCredentials']
> & {
  channel: ReturnType<TelegramChannelAccessService['mtprotoChannelReference']>;
};

const refuse = (message: string) => new ConflictException(message);

/** The deadlines these reads can hit. Any other wording stays out of the log. */
const ownDeadlines = new Set([
  'Telegram channel dialogs',
  'Telegram managed-post channel lookup',
  'Telegram managed-post identity lookup',
  'Telegram managed-post peer lookup',
  'Telegram managed-post reconciliation read',
  'Telegram post-history page',
  'Telegram published-copy identity lookup',
  'Telegram published-copy search',
  'Telegram recent-post identity lookup',
  'Telegram scheduled-message identity lookup',
]);
const expired =
  /^(.+?)( transport cleanup \(session remains owned\))? timed out after \d+ms$/;

/** GramJS may put raw RPC text here, so only a bare code passes. */
function readFailureCode(error: {
  errorMessage?: string;
  name?: string;
  message?: string;
}) {
  const message = error?.message ?? '';
  if (/ timed out after \d+ms$/.test(message)) {
    // Only our own constant wording is repeated, never a value from the message.
    const [, label = '', cleanup = ''] = expired.exec(message) ?? [];
    return ownDeadlines.has(label) ? `TIMEOUT: ${label}${cleanup}` : 'TIMEOUT';
  }
  const code = error?.errorMessage;
  return code && /^[A-Z][A-Z0-9_]{1,60}$/.test(code) ? code : error?.name;
}

/** Names the failed read. Only the Telegram code or error class is logged. */
function readStep<P extends Promise<unknown>>(step: string, read: P): P {
  // Observes the failure without wrapping, so the read keeps its own type.
  void read.catch((error: Parameters<typeof readFailureCode>[0]) => {
    Logger.warn(
      `Missing duplicate evidence read failed: ${step} (${readFailureCode(error)})`,
      'TelegramMissingNativeDuplicate',
    );
  });
  return read;
}

export function storedContent(post: {
  text: string | null;
  imageUrls: string[];
  mediaItems: Prisma.JsonValue;
  buttonRows: Prisma.JsonValue;
}) {
  return {
    text: post.text ?? '',
    media: normalizeTelegramPostMediaItems(post.mediaItems, post.imageUrls),
    buttons: normalizeTelegramPostButtonRows(post.buttonRows),
  };
}

/**
 * The channel's whole recorded past, not just the time after either row: posts
 * published by the app plus every synced Telegram message.
 */
export async function assertOnlyPublishedCopy(
  db: Prisma.TransactionClient,
  post: {
    id: string;
    workspaceId: string;
    telegramChannelId: string;
    text: string | null;
  },
  published: { id: string; telegramMessageIds: string[] },
) {
  const { workspaceId, telegramChannelId } = post;
  const [managed, synced] = await Promise.all([
    db.telegramManagedPost.findMany({
      where: {
        workspaceId,
        telegramChannelId,
        id: { notIn: [post.id, published.id] },
        OR: [
          { status: 'PUBLISHED' },
          { publishedAt: { not: null } },
          { telegramMessageIds: { isEmpty: false } },
        ],
      },
      select: { text: true },
    }),
    db.telegramPost.findMany({
      where: {
        workspaceId,
        telegramChannelId,
        telegramMessageId: { notIn: published.telegramMessageIds },
      },
      select: { text: true },
    }),
  ]);
  const text = normalizeManagedPostMarkup(post.text ?? '');
  if (
    managed.some(
      (copy) => normalizeManagedPostMarkup(copy.text ?? '') === text,
    ) ||
    synced.some((copy) => normalizeTelegramPlainText(copy.text ?? '') === text)
  )
    throw refuse('More than one published copy of this content exists.');
}

/** Any failed, partial or ambiguous read refuses; absence is never inferred from it. */
export async function readMissingDuplicateEvidence(
  mtproto: TelegramMtprotoClient,
  connection: Connection,
  expected: {
    senderTelegramUserId: string;
    scheduledId: string;
    publishedId: string;
    text: string;
    captionIdentity: string;
    photoUrl?: string;
    historyFrom: Date;
  },
) {
  const { scheduledId, publishedId } = expected;
  const matches = nativePostContentMatch(expected.text);
  // Kept apart from the destructuring, which would otherwise widen the types.
  const reads = Promise.all([
    readStep(
      'published message',
      mtproto.getPublishedIdentity({ ...connection, messageId: publishedId }),
    ),
    readStep(
      'history and scheduled queue',
      mtproto.getManagedPostMessages({
        ...connection,
        publishedMessageIds: [],
        scheduledMessageIds: [scheduledId],
        recentPublishedFrom: expected.historyFrom,
        recentPublishedUntil: new Date(),
        // Resolving a private channel again can outlast its dialog deadline.
        scheduledQueueSender: expected.senderTelegramUserId,
      }),
    ),
    readStep(
      'search',
      mtproto.searchPublishedMessages({
        ...connection,
        query: searchQuery(expected.text),
      }),
    ),
  ]);
  const [message, history, search] = await reads.catch(() => {
    throw refuse('Complete Telegram evidence could not be read.');
  });
  const queue = history.scheduledQueue;
  if (
    !queue ||
    !history.scheduledLookupComplete ||
    !history.recentPublishedComplete ||
    !search.complete
  )
    throw refuse('Telegram evidence is incomplete.');
  if (
    history.scheduled.some(({ id }) => id === scheduledId) ||
    queue.some((item) => item.id === scheduledId || matches(item))
  )
    throw refuse('A matching message is still scheduled in Telegram.');
  // Recent history covers a search index that lags. The search covers any age: an
  // older copy has the same words, so a query that finds this one finds it too.
  for (const messages of [history.recentPublished, search.messages]) {
    const copies = messages.filter(matches);
    if (copies.length !== 1 || copies[0].id !== publishedId)
      throw refuse(
        'Telegram history does not show exactly one published copy.',
      );
  }
  if (
    message.id !== publishedId ||
    !message.cancellationIdentity ||
    !message.date ||
    message.groupedId ||
    message.hasReplyMarkup !== false ||
    message.hasMedia !== Boolean(expected.photoUrl) ||
    message.captionIdentity !== expected.captionIdentity
  )
    throw refuse('The live published message does not match the stored copy.');
  if (
    expected.photoUrl &&
    !(await livePhotoMatches(
      mtproto,
      connection,
      publishedId,
      expected.photoUrl,
    ))
  )
    throw refuse('The live published photo does not match the stored photo.');
  return {
    messageId: publishedId,
    date: message.date,
    // Covers Telegram's photo ID, so a photo replaced after review changes it.
    identity: message.cancellationIdentity,
  };
}

/** The caption's longest words. A caption without any cannot be searched for. */
function searchQuery(text: string) {
  const words = new Set(text.match(/[\p{L}\p{N}]{3,}/gu));
  if (!words.size) throw new Error('No searchable words.');
  return [...words]
    .sort((a, b) => b.length - a.length)
    .slice(0, 5)
    .join(' ');
}

async function livePhotoMatches(
  mtproto: TelegramMtprotoClient,
  connection: Connection,
  messageId: string,
  photoUrl: string,
) {
  try {
    const [uploaded, [live, ...extra]] = await Promise.all([
      downloadTelegramPublishImage(photoUrl, 0),
      mtproto.downloadChannelMessagesMedia({
        ...connection,
        messageIds: [messageId],
      }),
    ]);
    return (
      Buffer.isBuffer(uploaded.buffer) &&
      live?.messageId === messageId &&
      !extra.length &&
      (await publishedPhotoMatches(uploaded.buffer, live.buffer))
    );
  } catch {
    return false;
  }
}
