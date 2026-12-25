import type { Logger } from '@nestjs/common';
import { Prisma, type TelegramManagedPost } from '@prisma/client';
import type { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { telegramReadFailureClass } from '@api/telegram/shared/mtproto/telegram-read-failure-class';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { TelegramChannelAccessService } from './telegram-channel-access.service';
import { normalizeManagedPostMarkup } from './telegram-managed-post-identity-text';
import { nativePostContentMatch } from './telegram-managed-post-rescheduler-repair';

/**
 * The live request owns the cancellation this long. Telegram's delete has a
 * 60 s deadline and renews the lease right before it, so a later reader never
 * meets a delete that is still running.
 */
const LEASE_MS = 90_000;
const RETRY_MS = 30_000;
/** Telegram publishes a scheduled message within seconds of its time. */
const PUBLISH_LAG_MS = 60_000;
/** A queue read this close to the time may already miss a published message. */
const QUEUE_MARGIN_MS = 5_000;
const LATE_MS = 10 * 60_000;
const LATE_RETRY_MS = 5 * 60_000;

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
 * interrupted replacement ends with the old post going out exactly once: from
 * Telegram's queue if the cancellation did not happen, else through the bot.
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
  const late = Date.now() - +scheduledAt > LATE_MS;
  const nextAttemptAt = new Date(
    Date.now() + (late ? LATE_RETRY_MS : RETRY_MS),
  );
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
      );
  if (state === 'CANCELLED') await finish(keptByBotData(intent.sourceId));
  // Telegram still has it or has sent it: the native schedule stays the truth.
  if (state === 'IN_TELEGRAM')
    await finish({
      deliveryClaimOwner: null,
      deliveryClaimExpiresAt: null,
      ...noReplacementIntent,
    });
  if (state === 'TOO_CLOSE')
    await finish({
      deliveryNextAttemptAt: new Date(+scheduledAt + PUBLISH_LAG_MS),
    });
}

/**
 * Only the original sender sees its queue. The queue is read before the
 * history: a message leaves the queue only by deletion or by going out, and
 * what goes out between the two reads is still seen in the history.
 */
async function nativeCopyState(
  { prisma, mtproto, access }: Dependencies,
  post: Interrupted,
  scheduledAt: Date,
  startedAt: Date,
) {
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
  if (
    queueReadAt > +scheduledAt - QUEUE_MARGIN_MS &&
    queueReadAt < +scheduledAt + PUBLISH_LAG_MS
  )
    return 'TOO_CLOSE';
  const history = await mtproto.getManagedPostMessages({
    ...remote,
    publishedMessageIds: [],
    scheduledMessageIds: [],
    recentPublishedFrom: new Date(+startedAt - PUBLISH_LAG_MS),
  });
  if (!history.recentPublishedComplete)
    throw new Error('The channel history could not be read completely.');
  // Sent at once or moved by a person in Telegram, it has another ID.
  const matches = nativePostContentMatch(
    normalizeManagedPostMarkup(post.text ?? ''),
  );
  const alike = {
    telegramScheduledMessageIds: queue.filter(matches),
    telegramMessageIds: history.recentPublished.filter(matches),
  };
  for (const field of [
    'telegramScheduledMessageIds',
    'telegramMessageIds',
  ] as const) {
    if (await hasUnowned(prisma, post, field, alike[field]))
      return 'IN_TELEGRAM';
  }
  return 'CANCELLED';
}

async function hasUnowned(
  prisma: PrismaService,
  post: Pick<TelegramManagedPost, 'id' | 'workspaceId' | 'telegramChannelId'>,
  field: 'telegramScheduledMessageIds' | 'telegramMessageIds',
  messages: Array<{ id: string }>,
) {
  if (!messages.length) return false;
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
  return messages.some(({ id }) => !known.has(id));
}
