import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  extractInternalPostLinkIds,
  extractSynchronizedTelegramPostLinkIds,
} from '@api/telegram/shared/imports/internal-post-links';
import { buildStableTelegramPostUrl } from '@api/telegram/shared/imports/telegram-post-url';
import type { PrismaService } from '../../../prisma/prisma.service';
import { UnresolvedManagedPostLinksError } from './telegram-posts.errors';
import { primaryMessageId } from './managed-post-identity-normalize';
import { normalizeTelegramPostMediaItems } from '@telegram-system/shared';

const managedLinkTargetSelect = {
  id: true,
  title: true,
  status: true,
  scheduledAt: true,
  scheduleTargetAt: true,
  scheduleIntentTimes: true,
  telegramIdVerificationStatus: true,
  telegramRemoteStatus: true,
  telegramMessageIds: true,
  imageUrls: true,
  mediaItems: true,
  telegramChannel: { select: { telegramChatId: true } },
} as const;
const synchronizedLinkTargetSelect = {
  id: true,
  telegramMessageId: true,
  telegramChannel: { select: { telegramChatId: true } },
} as const;
type ManagedTarget = Prisma.TelegramManagedPostGetPayload<{
  select: typeof managedLinkTargetSelect;
}>;
type SynchronizedTarget = Prisma.TelegramPostGetPayload<{
  select: typeof synchronizedLinkTargetSelect;
}>;
export type ScheduleLinkTargets = {
  managed: ManagedTarget[];
  synchronized: SynchronizedTarget[];
};

/** Resolve all targets with at most one read of each table. */
export async function loadScheduleLinkTargets(
  prisma: PrismaService,
  workspaceId: string,
  texts: Array<string | null>,
): Promise<ScheduleLinkTargets> {
  const ids = [
    ...new Set(texts.flatMap((text) => extractInternalPostLinkIds(text ?? ''))),
  ];
  const synchronizedIds = [
    ...new Set(
      texts.flatMap((text) =>
        extractSynchronizedTelegramPostLinkIds(text ?? ''),
      ),
    ),
  ];
  const [managed, synchronized] = await Promise.all([
    ids.length
      ? prisma.telegramManagedPost.findMany({
          where: { workspaceId, id: { in: ids } },
          select: managedLinkTargetSelect,
        })
      : [],
    synchronizedIds.length
      ? prisma.telegramPost.findMany({
          where: { workspaceId, id: { in: synchronizedIds } },
          select: synchronizedLinkTargetSelect,
        })
      : [],
  ]);
  return { managed, synchronized };
}

export function validateScheduleLinks(
  post: { id: string; text: string | null },
  scheduledAt: Date,
  targets: ScheduleLinkTargets,
  native = false,
) {
  for (const id of extractSynchronizedTelegramPostLinkIds(post.text ?? '')) {
    const target = targets.synchronized.find((item) => item.id === id);
    if (
      !target ||
      !buildStableTelegramPostUrl({
        telegramChatId: target.telegramChannel.telegramChatId,
        messageId: target.telegramMessageId,
      })
    )
      throw new UnresolvedManagedPostLinksError(
        `Synchronized Telegram post ${id} is unavailable.`,
        1,
      );
  }
  const ids = extractInternalPostLinkIds(post.text ?? '');
  for (const id of ids) {
    const target = targets.managed.find((item) => item.id === id);
    const published =
      target?.status === 'PUBLISHED' &&
      target.telegramIdVerificationStatus === 'VERIFIED' &&
      target.telegramRemoteStatus === 'PUBLISHED' &&
      (() => {
        const messageId = primaryMessageId(
          target.telegramMessageIds,
          normalizeTelegramPostMediaItems(target.mediaItems, target.imageUrls)
            .length,
        );
        return (
          messageId &&
          buildStableTelegramPostUrl({
            telegramChatId: target.telegramChannel.telegramChatId,
            messageId,
          })
        );
      })();
    const earlier =
      target?.status === 'SCHEDULED' &&
      (!native || (target.telegramRemoteStatus === 'SCHEDULED' && target.telegramIdVerificationStatus !== 'MISSING')) &&
      !['MISSING', 'BROKEN', 'AUTO_DELETED', 'UNKNOWN'].includes(
        target.telegramRemoteStatus,
      ) &&
      target.scheduledAt &&
      target.scheduledAt < scheduledAt &&
      (!target.scheduleTargetAt || target.scheduleTargetAt < scheduledAt) &&
      !(target.scheduleIntentTimes ?? []).some((time) => time >= scheduledAt);
    if (!target || id === post.id || (!published && !earlier)) {
      throw new UnresolvedManagedPostLinksError(
        `Internal post link target "${target?.title ?? id}" must be published or scheduled earlier.`,
        1,
      );
    }
  }
}

export async function assertScheduleLinks(
  prisma: PrismaService,
  workspaceId: string,
  post: { id: string; text: string | null },
  scheduledAt: Date,
  native = false,
) {
  const targets = await loadScheduleLinkTargets(prisma, workspaceId, [
    post.text,
  ]);
  validateScheduleLinks(post, scheduledAt, targets, native);
}

/** Re-read user-action inputs just before the publisher can change a schedule. */
export async function assertLiveScheduleLinks(
  prisma: PrismaService,
  workspaceId: string,
  channelId: string,
  postId: string,
  scheduledAt: Date,
) {
  const post = await prisma.telegramManagedPost.findFirst({
    where: { id: postId, workspaceId, telegramChannelId: channelId },
    select: { id: true, text: true },
  });
  if (!post) throw new ConflictException('Post changed before scheduling.');
  await assertScheduleLinks(prisma, workspaceId, post, scheduledAt);
  await assertNoScheduledLinkDependants(
    prisma,
    workspaceId,
    postId,
    scheduledAt,
  );
}

/** Run before a user action can invalidate an accepted schedule. */
export async function assertNoScheduledLinkDependants(
  prisma: PrismaService,
  workspaceId: string,
  postId: string,
  laterThan?: Date,
) {
  const candidates = await prisma.telegramManagedPost.findMany({
    where: {
      workspaceId,
      id: { not: postId },
      status: 'SCHEDULED',
      text: { contains: `tg-post:${postId}` },
    },
    select: {
      id: true,
      title: true,
      text: true,
      scheduledAt: true,
      scheduleTargetAt: true,
      scheduleIntentTimes: true,
    },
  });
  const dependants = candidates.filter((post) => {
    if (!extractInternalPostLinkIds(post.text ?? '').includes(postId))
      return false;
    if (!laterThan) return true;
    const times = [
      post.scheduledAt,
      post.scheduleTargetAt,
      ...(post.scheduleIntentTimes ?? []),
    ].filter((time): time is Date => time instanceof Date);
    return !times.length || times.some((time) => time <= laterThan);
  });
  if (dependants.length) {
    throw new ConflictException(
      `Scheduled posts link to this post: ${dependants.map(({ title, id }) => `"${title}" (${id})`).join(', ')}.`,
    );
  }
}

/** Run before a group leaves its channel: checks every schedule and link in it. */
export async function assertGroupScheduleLinks(
  prisma: PrismaService,
  workspaceId: string,
  posts: Array<
    Pick<
      ManagedTarget,
      | 'id'
      | 'status'
      | 'scheduledAt'
      | 'scheduleTargetAt'
      | 'scheduleIntentTimes'
    > & { text: string | null }
  >,
) {
  const scheduledPosts = posts.filter(({ status }) => status === 'SCHEDULED');
  if (scheduledPosts.length) {
    const targets = await loadScheduleLinkTargets(
      prisma,
      workspaceId,
      scheduledPosts.map(({ text }) => text),
    );
    for (const post of scheduledPosts) {
      if (!post.scheduledAt)
        throw new ConflictException(
          `Scheduled post ${post.id} has no verified time.`,
        );
      const times = [
        post.scheduledAt,
        post.scheduleTargetAt,
        ...(post.scheduleIntentTimes ?? []),
      ].filter((time): time is Date => time instanceof Date);
      for (const time of times) validateScheduleLinks(post, time, targets);
    }
  }

  const groupPostIds = new Set(posts.map(({ id }) => id));
  if (!groupPostIds.size) return;
  const candidates = await prisma.telegramManagedPost.findMany({
    where: {
      workspaceId,
      status: 'SCHEDULED',
      OR: [...groupPostIds].map((id) => ({
        text: { contains: `tg-post:${id}` },
      })),
    },
    select: { id: true, title: true, text: true },
  });
  const dependants = candidates.filter(({ text }) =>
    extractInternalPostLinkIds(text ?? '').some((id) => groupPostIds.has(id)),
  );
  if (dependants.length)
    throw new ConflictException(
      `Scheduled posts link to this group: ${dependants.map(({ title, id }) => `"${title}" (${id})`).join(', ')}.`,
    );
}

/** A confirmed Telegram cancellation must still be committed as a draft. */
export async function linkWarningAfterCancellation(
  prisma: PrismaService,
  workspaceId: string,
  postId: string,
): Promise<string | null> {
  try {
    await assertNoScheduledLinkDependants(prisma, workspaceId, postId);
    return null;
  } catch (error) {
    return error instanceof ConflictException
      ? error.message
      : 'Could not check scheduled dependants.';
  }
}
