import type { Logger } from '@nestjs/common';
import { Prisma, type TelegramManagedPost } from '@prisma/client';
import { normalizeTelegramPostMediaItems } from '@telegram-system/shared';
import type { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { telegramReadFailureClass } from '@api/telegram/shared/mtproto/telegram-read-failure-class';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { TelegramChannelAccessService } from './telegram-channel-access.service';
import {
  normalizeManagedPostMarkup,
  normalizeTelegramPlainText,
} from './telegram-managed-post-identity-text';
import {
  NATIVE_SCHEDULE_MISSING,
  nativePostContentMatch,
} from './telegram-managed-post-rescheduler-repair';

/**
 * The live request owns the cancellation this long. Telegram's delete has a
 * 60 s deadline and renews the lease right before it, so a later reader never
 * meets a delete that is still running.
 */
const LEASE_MS = 90_000;
const RETRY_MS = 30_000;
/**
 * Read this close to the time or later, an absent message may be going out: it
 * can have left the queue and not be in the history yet.
 */
const QUEUE_MARGIN_MS = 15_000;
/** Then a person decides; the overdue report goes out at the same moment. */
const GIVE_UP_MS = 10 * 60_000;
/** Shown on the post while the system keeps checking. */
export const REPLACEMENT_UNCONFIRMED =
  'REPLACEMENT_UNCONFIRMED: the replacement was interrupted and Telegram does not show clearly whether this post is still scheduled. Check the queue and the channel in Telegram; nothing is sent until this is clear.';

export type NativeCancellationReplacement = { sourceId: string };

/** Saved with the claim, before Telegram is asked to delete anything. */
export const replacementIntentData = ({
  sourceId,
}: NativeCancellationReplacement) => ({
  botApiConversionIntent: {
    sourceId,
    replacement: true,
    startedAt: new Date().toISOString(),
  },
  ...replacementLease(),
});
export const replacementLease = () => ({
  deliveryNextAttemptAt: new Date(Date.now() + LEASE_MS),
});
export const noReplacementIntent = {
  botApiConversionIntent: Prisma.DbNull,
  deliveryNextAttemptAt: null,
};

/** The old post is out of Telegram's queue: the bot sends it at its time. */
export const keptByBotData = (sourceId: string) =>
  ({
    sourceType: 'BOT',
    sourceId,
    botOnlySchedule: true,
    scheduleMode: 'LOCAL',
    telegramRemoteStatus: 'NONE',
    telegramScheduledMessageIds: [],
    deliveryClaimOwner: null,
    deliveryClaimExpiresAt: null,
    ...noReplacementIntent,
    lastError: null,
    lastTelegramSyncNote:
      'The replacement did not finish after the native copy was cancelled; scheduled locally for Bot API delivery.',
  }) satisfies Prisma.TelegramManagedPostUncheckedUpdateInput;

/** A replacement whose request died or lost Telegram's answer. */
export const interruptedReplacementWhere = {
  status: 'SCHEDULED',
  sourceType: 'MTPROTO',
  deliveryClaimOwner: { startsWith: 'native-cancel' },
  deliveryNextAttemptAt: { not: null },
  botApiConversionIntent: { path: ['replacement'], equals: true },
} satisfies Prisma.TelegramManagedPostWhereInput;

type Dependencies = {
  prisma: PrismaService;
  mtproto: TelegramMtprotoClient;
  access: TelegramChannelAccessService;
  logger: Logger;
};
type Interrupted = Prisma.TelegramManagedPostGetPayload<{
  include: { telegramChannel: true };
}>;

/**
 * Runs beside the ordinary publication pass and never holds it. Every
 * interrupted replacement with clear evidence ends with the old post going out
 * once: from Telegram's queue if the cancellation did not happen, else through
 * the bot. Without it nothing is sent, and the post says so to a person.
 */
export async function recoverInterruptedReplacements(deps: Dependencies) {
  const posts = await deps.prisma.telegramManagedPost.findMany({
    where: {
      ...interruptedReplacementWhere,
      deliveryNextAttemptAt: { lte: new Date() },
    },
    include: { telegramChannel: true },
    orderBy: { scheduledAt: 'asc' },
    take: 25,
  });
  await Promise.all(
    posts.map((post) =>
      recover(deps, post).catch((error) =>
        // The class only: the exception text can carry session material.
        deps.logger.warn(
          `Interrupted replacement of post ${post.id} is not resolved yet: class=${telegramReadFailureClass(error)}`,
        ),
      ),
    ),
  );
  if (posts.length)
    notifyScheduledTaskDueWorkChanged('telegram.managed_posts.publish_due');
}

async function recover(deps: Dependencies, post: Interrupted) {
  const { prisma } = deps;
  const { scheduledAt } = post;
  const intent = post.botApiConversionIntent as {
    sourceId: string;
    startedAt: string;
  };
  if (!scheduledAt) return;
  const owned = {
    id: post.id,
    workspaceId: post.workspaceId,
    status: 'SCHEDULED',
    scheduledAt,
    deliveryClaimOwner: post.deliveryClaimOwner,
  } satisfies Prisma.TelegramManagedPostWhereInput;
  const nextAttemptAt = new Date(Date.now() + RETRY_MS);
  // One process per attempt; a failed read is repeated at this time.
  const attempt = await prisma.telegramManagedPost.updateMany({
    where: { ...owned, deliveryNextAttemptAt: post.deliveryNextAttemptAt },
    data: { deliveryNextAttemptAt: nextAttemptAt },
  });
  if (attempt.count !== 1) return;
  const finish = (data: Prisma.TelegramManagedPostUncheckedUpdateInput) =>
    prisma.telegramManagedPost.updateMany({
      where: { ...owned, deliveryNextAttemptAt: nextAttemptAt },
      data,
    });

  const state = post.deliveryClaimOwner?.startsWith('native-cancel-acked:')
    ? 'CANCELLED'
    : await nativeCopyState(
        deps,
        post,
        scheduledAt,
        new Date(intent.startedAt),
      ).catch((error) => {
        // The class only: the exception text can carry session material.
        deps.logger.warn(
          `Interrupted replacement of post ${post.id} could not be checked: class=${telegramReadFailureClass(error)}`,
        );
        return 'UNCLEAR' as const;
      });
  if (state === 'CANCELLED') await finish(keptByBotData(intent.sourceId));
  // Telegram still has it or has sent it: the native schedule stays the truth.
  else if (state === 'IN_TELEGRAM')
    await finish({ ...released, lastError: null });
  else if (Date.now() < +scheduledAt + GIVE_UP_MS)
    await finish({ lastError: REPLACEMENT_UNCONFIRMED });
  // A held post is never reported as overdue and cannot be rescheduled: hand it
  // over as an ordinary missing native schedule, whose restore checks Telegram.
  else
    await finish({
      ...released,
      status: 'FAILED',
      lastError: NATIVE_SCHEDULE_MISSING,
      telegramRemoteStatus: 'MISSING',
      telegramIdVerificationStatus: 'MISSING',
      lastTelegramSyncNote: REPLACEMENT_UNCONFIRMED,
    });
}

const released = {
  deliveryClaimOwner: null,
  deliveryClaimExpiresAt: null,
  ...noReplacementIntent,
};

type RemoteMessage = {
  id: string;
  text: string;
  hasMedia: boolean;
  date: string | null;
};

/** Only the original sender sees its queue, so it is the one that is read. */
async function nativeCopyState(
  { prisma, mtproto, access }: Dependencies,
  post: Interrupted,
  scheduledAt: Date,
  startedAt: Date,
): Promise<'CANCELLED' | 'IN_TELEGRAM' | 'UNCLEAR'> {
  if (!post.sourceId) throw new Error('The original sender is unknown.');
  const account = await access.connectedAccount(
    post.workspaceId,
    post.telegramChannelId,
    post.sourceId,
  );
  const remote = {
    ...access.accountCredentials(account),
    channel: access.mtprotoChannelReference(post.telegramChannel),
  };
  const queue = await mtproto.getScheduledHistory(remote);
  const queueReadAt = Date.now();
  const ids = new Set(post.telegramScheduledMessageIds);
  if (queue.some(({ id }) => ids.has(id))) return 'IN_TELEGRAM';
  const history = await mtproto.getManagedPostMessages({
    ...remote,
    publishedMessageIds: [],
    scheduledMessageIds: [],
    recentPublishedFrom: startedAt,
  });
  if (!history.recentPublishedComplete)
    throw new Error('The channel history could not be read completely.');

  // Sent at once or moved by a person in Telegram, the post has another ID.
  // Only the same content proves that; a merely similar message proves nothing
  // either way, so the post is neither released nor sent.
  const text = normalizeManagedPostMarkup(post.text ?? '');
  const hasMedia =
    normalizeTelegramPostMediaItems(post.mediaItems, post.imageUrls).length > 0;
  const same = (message: RemoteMessage) =>
    Boolean(text) &&
    normalizeTelegramPlainText(message.text || '') === text &&
    Boolean(message.hasMedia) === hasMedia;
  const similar = nativePostContentMatch(text);
  const queued = await unowned(
    prisma,
    post,
    'telegramScheduledMessageIds',
    queue.filter(similar),
  );
  const published = await unowned(
    prisma,
    post,
    'telegramMessageIds',
    history.recentPublished.filter(similar),
  );
  const second = (date: Date | string | null) =>
    date ? Math.floor(+new Date(date) / 1_000) : null;
  if (
    published.some(same) ||
    queued.some(
      (message) =>
        same(message) && second(message.date) === second(scheduledAt),
    )
  )
    return 'IN_TELEGRAM';
  if (
    queued.length ||
    published.length ||
    queueReadAt > +scheduledAt - QUEUE_MARGIN_MS
  )
    return 'UNCLEAR';
  return 'CANCELLED';
}

/** The messages that no other post of the channel owns. */
async function unowned<T extends { id: string }>(
  prisma: PrismaService,
  post: Pick<TelegramManagedPost, 'id' | 'workspaceId' | 'telegramChannelId'>,
  field: 'telegramScheduledMessageIds' | 'telegramMessageIds',
  messages: T[],
) {
  if (!messages.length) return messages;
  const owners = await prisma.telegramManagedPost.findMany({
    where: {
      id: { not: post.id },
      workspaceId: post.workspaceId,
      telegramChannelId: post.telegramChannelId,
      [field]: { hasSome: messages.map(({ id }) => id) },
    },
    select: { telegramScheduledMessageIds: true, telegramMessageIds: true },
  });
  const known = new Set(owners.flatMap((owner) => owner[field]));
  return messages.filter(({ id }) => !known.has(id));
}
