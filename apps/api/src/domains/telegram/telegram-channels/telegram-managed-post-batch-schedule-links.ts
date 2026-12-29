import { ConflictException } from '@nestjs/common';
import type { TelegramManagedPost } from '@prisma/client';
import { extractInternalPostLinkIds } from '@api/telegram/shared/imports/internal-post-links';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  loadBatchDependants,
  type Dependant,
} from './telegram-managed-post-batch-links';
import {
  loadScheduleLinkTargets,
  validateScheduleLinks,
} from './telegram-managed-post-link-guard';

type BatchPost = Pick<
  TelegramManagedPost,
  | 'id'
  | 'title'
  | 'text'
  | 'status'
  | 'scheduledAt'
  | 'scheduleTargetAt'
  | 'scheduleIntentTimes'
>;
type Request = { postId: string; scheduledAt: Date };

/** Load the link graph once; advance its state only after each successful write. */
export async function prepareBatchScheduleLinks(
  prisma: PrismaService,
  workspaceId: string,
  posts: BatchPost[],
  requests: Request[],
) {
  const [targets, dependants] = await Promise.all([
    loadScheduleLinkTargets(
      prisma,
      workspaceId,
      posts.map((post) => post.text),
    ),
    loadBatchDependants(
      prisma,
      workspaceId,
      requests.map((item) => item.postId),
    ),
  ]);
  const byId = new Map(posts.map((post) => [post.id, post]));
  const requested = new Map(
    requests.map((item) => [item.postId, item.scheduledAt]),
  );
  const prerequisites = new Map(
    requests.map((item) => [item.postId, new Set<string>()]),
  );
  for (const source of posts) {
    const sourceAt = requested.get(source.id);
    if (!sourceAt) continue;
    for (const targetId of extractInternalPostLinkIds(source.text ?? '')) {
      const targetAt = requested.get(targetId);
      const target = byId.get(targetId);
      if (!targetAt || !target || targetId === source.id) continue;
      if (
        target.status !== 'SCHEDULED' ||
        !target.scheduledAt ||
        sourceAt <= target.scheduledAt
      )
        prerequisites.get(source.id)!.add(targetId);
      else if (
        source.status === 'SCHEDULED' &&
        source.scheduledAt &&
        targetAt >= source.scheduledAt
      )
        prerequisites.get(targetId)!.add(source.id);
    }
  }
  const pending = [...requests];
  const ordered: Request[] = [];
  while (pending.length) {
    const waiting = new Set(pending.map((item) => item.postId));
    const index = pending.findIndex((item) =>
      [...prerequisites.get(item.postId)!].every((id) => !waiting.has(id)),
    );
    if (index < 0) {
      ordered.push(...pending);
      break;
    }
    ordered.push(pending.splice(index, 1)[0]);
  }
  const validate = (post: BatchPost, scheduledAt: Date) => {
    validateScheduleLinks(post, scheduledAt, targets);
    const blocked = (dependants.get(post.id) ?? []).filter((row) => {
      const times = [
        row.scheduledAt,
        row.scheduleTargetAt,
        ...(row.scheduleIntentTimes ?? []),
      ].filter((time): time is Date => time instanceof Date);
      return !times.length || times.some((time) => time <= scheduledAt);
    });
    if (blocked.length)
      throw new ConflictException(
        `Scheduled posts link to this post: ${blocked.map(({ title, id }) => `"${title}" (${id})`).join(', ')}.`,
      );
  };
  const markScheduled = (post: BatchPost, result: TelegramManagedPost) => {
    const {
      status,
      scheduledAt,
      scheduleTargetAt,
      scheduleIntentTimes,
      telegramRemoteStatus,
      telegramIdVerificationStatus,
      telegramMessageIds,
      imageUrls,
      mediaItems,
    } = result;
    const target = targets.managed.find((item) => item.id === post.id);
    if (target)
      Object.assign(target, {
        status,
        scheduledAt,
        scheduleTargetAt,
        scheduleIntentTimes,
        telegramRemoteStatus,
        telegramIdVerificationStatus,
        telegramMessageIds,
        imageUrls,
        mediaItems,
      });
    for (const rows of dependants.values())
      for (const row of rows)
        if (row.id === post.id)
          Object.assign(row, {
            scheduledAt,
            scheduleTargetAt,
            scheduleIntentTimes,
          });
    for (const id of extractInternalPostLinkIds(post.text ?? '')) {
      if (!requested.has(id) || id === post.id) continue;
      const rows = dependants.get(id) ?? [];
      if (!rows.some((row) => row.id === post.id)) {
        const row: Dependant = {
          id: post.id,
          title: post.title,
          text: post.text,
          scheduledAt,
          scheduleTargetAt,
          scheduleIntentTimes,
        };
        dependants.set(id, [...rows, row]);
      }
    }
  };
  return { ordered, validate, markScheduled };
}
