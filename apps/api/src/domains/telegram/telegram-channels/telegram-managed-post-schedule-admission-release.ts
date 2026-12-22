import { Logger } from '@nestjs/common';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import type { TelegramChannelAccessService } from './telegram-channel-access.service';
import { releaseManagedPostSchedule } from './telegram-managed-post-schedule-admission';
import { isDefiniteSendRejection } from './telegram-managed-post-send-journal.service';
import { telegramPostsBadRequest } from './telegram-posts.errors';

/** Longer than the publication deadline: a younger admission may be in flight. */
const IN_FLIGHT_MS = 2 * 60_000;
/** Telegram publishes a scheduled message within seconds of its time. */
const PUBLISH_LAG_MS = 60_000;

/** A definite non-send frees the post; an unclear outcome keeps it held. */
export async function releaseRefusedScheduleAdmission(
  prisma: PrismaService,
  postId: string,
  admission: Promise<unknown> | undefined,
  error: unknown,
) {
  if (!admission || !isDefiniteSendRejection(error)) return;
  // The deadline can win against a running admission: wait for its outcome.
  await admission.then(
    () =>
      releaseManagedPostSchedule(prisma, postId).catch(() =>
        Logger.warn(
          `Schedule admission of post ${postId} was not released`,
          'TelegramManagedPostPublisher',
        ),
      ),
    () => undefined,
  );
}

const stillHeld = (message: string) =>
  telegramPostsBadRequest('TELEGRAM_POST_SCHEDULE_IN_PROGRESS', message);

/**
 * Owner action after an unclear outcome: release the admission only when
 * Telegram shows no message of this post. Nothing is sent or cancelled.
 */
export async function releaseUnconfirmedScheduleAdmission(input: {
  prisma: PrismaService;
  mtproto: TelegramMtprotoClient;
  access: TelegramChannelAccessService;
  workspaceId: string;
  channelId: string;
  postId: string;
}) {
  const { prisma, mtproto, access, workspaceId, channelId, postId } = input;
  const admission =
    await prisma.telegramManagedPostScheduleAdmission.findUnique({
      where: { postId, workspaceId, channelId },
      include: { post: { include: { telegramChannel: true } } },
    });
  const post = admission?.post;
  if (
    !post ||
    (post.status !== 'FAILED' && post.status !== 'DRAFT') ||
    post.telegramScheduledMessageIds.length ||
    post.telegramMessageIds.length
  )
    return;
  const claimed =
    post.deliveryClaimOwner &&
    (!post.deliveryClaimExpiresAt || post.deliveryClaimExpiresAt > new Date());
  if (claimed || Date.now() - +admission.createdAt < IN_FLIGHT_MS)
    throw stillHeld(
      'Scheduling may still be running. Check the post again in two minutes.',
    );

  const at = admission.scheduledAt.getTime();
  const account = await access.connectedAccount(workspaceId, channelId);
  const remote = {
    ...access.accountCredentials(account),
    channel: access.mtprotoChannelReference(post.telegramChannel),
  };
  const queued = (
    await mtproto.getScheduledHistory({
      ...remote,
      requirePostingAccess: true,
    })
  ).filter(
    ({ date }) => date && Math.floor(Date.parse(date) / 1_000) * 1_000 === at,
  );
  let published: typeof queued = [];
  // A due message has left the queue: it may already be in the channel.
  if (at <= Date.now() + PUBLISH_LAG_MS) {
    const history = await mtproto.getManagedPostMessages({
      ...remote,
      publishedMessageIds: [],
      scheduledMessageIds: [],
      recentPublishedFrom: new Date(at - PUBLISH_LAG_MS),
      recentPublishedUntil: new Date(at + PUBLISH_LAG_MS),
    });
    if (!history.recentPublishedComplete)
      throw stillHeld('The channel history could not be read completely.');
    published = history.recentPublished.filter(
      ({ date }) => date && Math.abs(Date.parse(date) - at) <= PUBLISH_LAG_MS,
    );
  }
  for (const [field, messages] of [
    ['telegramScheduledMessageIds', queued],
    ['telegramMessageIds', published],
  ] as const) {
    if (!messages.length) continue;
    const owners = await prisma.telegramManagedPost.findMany({
      where: {
        id: { not: postId },
        workspaceId,
        telegramChannelId: channelId,
        [field]: { hasSome: messages.map(({ id }) => id) },
      },
      select: { telegramScheduledMessageIds: true, telegramMessageIds: true },
    });
    const known = new Set(owners.flatMap((owner) => owner[field]));
    if (messages.some(({ id }) => !known.has(id)))
      throw stillHeld(
        'Telegram has a message at the scheduled time that no post owns. Delete it in Telegram or link it to this post, then check again.',
      );
  }
  await prisma.telegramManagedPostScheduleAdmission.deleteMany({
    where: { postId, createdAt: admission.createdAt },
  });
}
