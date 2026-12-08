import { ConflictException } from '@nestjs/common';
import type { Prisma, CrossPromotionPlan } from '@prisma/client';
import type {
  CrossPromotionRescheduleChange,
  CrossPromotionLocalRescheduleReceipt,
} from '@telegram-system/shared';
import { readTelegramImportClock } from '../../telegram/telegram-channels/telegram-import-operation-time';
import { parseRescheduleInstant } from '../../telegram/telegram-channels/telegram-local-reschedule.service';
import { persistLocalManagedPostScheduleInTransaction } from '../../telegram/telegram-channels/telegram-managed-post-schedule-admission';
import { requireNotActiveDirectManagedPosts } from '../../telegram/telegram-channels/telegram-managed-post-ownership';
import { firstLifecycleAt } from './cross-promotion-plan-input';
import { prepareLocalPromotionSchedule } from './cross-promotion-local-reschedule-input';

/** Caller holds the exact plan row lock during this short, all-local effect. */
export async function applyPromotionLocalSchedule(
  tx: Prisma.TransactionClient,
  row: CrossPromotionPlan,
  changes: CrossPromotionRescheduleChange[],
  now: Date,
  maxHoldMs: number,
) {
  const { workspaceId, id: planId } = row;
  const next = prepareLocalPromotionSchedule(row, changes);
  if (
    changes.some(
      (change) => Date.parse(change.originalScheduledAt) <= +now + maxHoldMs,
    )
  )
    throw new ConflictException(
      'An original publication is too close to its delivery deadline.',
    );
  const postIds = changes.map((change) => change.postId);
  await requireNotActiveDirectManagedPosts(tx, {
    workspaceId,
    postIds,
  });
  const posts = await tx.telegramManagedPost.findMany({
    where: {
      workspaceId,
      id: { in: postIds },
      status: 'SCHEDULED',
      scheduleMode: 'LOCAL',
      sourceType: 'BOT',
      sourceId: { not: null },
      origin: 'SYSTEM',
      telegramRemoteStatus: 'NONE',
      publishedAt: null,
      deliveryClaimOwner: null,
      deliveryClaimExpiresAt: null,
      nativeScheduleLineageRequired: false,
      telegramScheduledMessageIds: { isEmpty: true },
      telegramMessageIds: { isEmpty: true },
      sendOperations: { none: {} },
      postBatchDelivery: { is: null },
      mutualPromotionDelivery: { is: null },
      adSalePlacements: { none: {} },
      telegramChannel: { isActive: true, archivedAt: null },
    },
  });
  const postsById = new Map(posts.map((post) => [post.id, post]));
  const other = await tx.crossPromotionPlan.findFirst({
    where: {
      workspaceId,
      id: { not: planId },
      OR: postIds.map((postId) => ({
        placementPostIds: {
          array_contains: [{ managedPostId: postId }],
        },
      })),
    },
    select: { id: true },
  });
  if (other)
    throw new ConflictException(
      'A publication is linked to another promotion.',
    );
  const results: CrossPromotionLocalRescheduleReceipt['results'] = [];
  for (const change of changes) {
    const post = postsById.get(change.postId);
    const oldTime = parseRescheduleInstant(change.originalScheduledAt);
    const newTime = parseRescheduleInstant(change.scheduledAt);
    if (
      !post?.sourceId ||
      post.telegramChannelId !== change.channelId ||
      +post.updatedAt !== +parseRescheduleInstant(change.expectedRevision) ||
      !post.scheduledAt ||
      +post.scheduledAt !== +oldTime ||
      oldTime <= now ||
      newTime <= now
    )
      throw new ConflictException(
        'The original LOCAL publication schedule has changed.',
      );
    const updated = await persistLocalManagedPostScheduleInTransaction(
      tx,
      post,
      newTime,
      { sourceId: post.sourceId, sourceType: 'BOT' },
      undefined,
      undefined,
      null,
    );
    results.push({
      ...change,
      resultRevision: updated.updatedAt.toISOString(),
      sourceId: post.sourceId,
    });
  }
  const finished = await readTelegramImportClock(tx);
  if (
    changes.some(
      (change) =>
        parseRescheduleInstant(change.scheduledAt) <= finished ||
        parseRescheduleInstant(change.originalScheduledAt) <= finished,
    )
  )
    throw new ConflictException(
      'A publication deadline elapsed before the schedule was saved.',
    );
  const resultPlanRevision = new Date(Math.max(+finished, +row.updatedAt + 1));
  await tx.crossPromotionPlan.update({
    where: {
      id: planId,
      workspaceId,
      updatedAt: row.updatedAt,
    },
    data: {
      publicationPost: next.publicationPost,
      scheduledAt: new Date(next.scheduledAt),
      trackingEndsAt: next.trackingEndsAt
        ? new Date(next.trackingEndsAt)
        : null,
      nextDueAt: firstLifecycleAt(next),
      updatedAt: resultPlanRevision,
    },
  });
  return { results, resultPlanRevision, finished };
}
