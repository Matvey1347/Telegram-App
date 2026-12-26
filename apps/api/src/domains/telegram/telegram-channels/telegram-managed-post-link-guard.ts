import { ConflictException } from '@nestjs/common';
import {
  extractInternalPostLinkIds,
  extractSynchronizedTelegramPostLinkIds,
} from '@api/telegram/shared/imports/internal-post-links';
import { buildStableTelegramPostUrl } from '@api/telegram/shared/imports/telegram-post-url';
import type { PrismaService } from '../../../prisma/prisma.service';
import { UnresolvedManagedPostLinksError } from './telegram-posts.errors';
import { primaryMessageId } from './managed-post-identity-normalize';
import { normalizeTelegramPostMediaItems } from '@telegram-system/shared';

export async function assertScheduleLinks(
  prisma: PrismaService,
  workspaceId: string,
  post: { id: string; text: string | null },
  scheduledAt: Date,
) {
  const synchronizedIds = extractSynchronizedTelegramPostLinkIds(
    post.text ?? '',
  );
  if (synchronizedIds.length) {
    const targets = await prisma.telegramPost.findMany({
      where: { workspaceId, id: { in: synchronizedIds } },
      select: {
        id: true,
        telegramMessageId: true,
        telegramChannel: { select: { telegramChatId: true } },
      },
    });
    for (const id of synchronizedIds) {
      const target = targets.find((item) => item.id === id);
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
  }
  const ids = extractInternalPostLinkIds(post.text ?? '');
  if (!ids.length) return;
  const targets = await prisma.telegramManagedPost.findMany({
    where: { workspaceId, id: { in: ids } },
    select: {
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
    },
  });
  for (const id of ids) {
    const target = targets.find((item) => item.id === id);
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

export async function scheduledLinkDependantsForBatch(
  prisma: PrismaService,
  workspaceId: string,
  postIds: string[],
) {
  const candidates = await prisma.telegramManagedPost.findMany({
    where: {
      workspaceId,
      status: 'SCHEDULED',
      OR: postIds.map((id) => ({ text: { contains: `tg-post:${id}` } })),
    },
    select: { id: true, title: true, text: true },
  });
  const byTarget = new Map<string, string[]>();
  const selected = new Set(postIds);
  for (const post of candidates) {
    for (const target of extractInternalPostLinkIds(post.text ?? '')) {
      if (target === post.id || !selected.has(target)) continue;
      byTarget.set(target, [
        ...(byTarget.get(target) ?? []),
        `"${post.title}" (${post.id})`,
      ]);
    }
  }
  return byTarget;
}
