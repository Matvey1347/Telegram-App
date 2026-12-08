import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { readTelegramImportClock } from '../../telegram/telegram-channels/telegram-import-operation-time';
import { stableCrossPromotionJson } from './cross-promotion-json';
import type { CrossPromotionPlacementPost } from '@telegram-system/shared';
import type { ScheduledPost } from './cross-promotion-placement-input';

export type LifecycleDeletionTarget = {
  postId: string;
  channelId: string;
  publicationId: string | null;
  scheduledAt: string;
  deleteAt: string;
  publishedAt: string | null;
  messageIds: string[];
};

/** Revalidate the actual slot contract and published identity immediately before
 * the external deletion. No scheduled message can enter this deletion lane. */
export async function assertLifecycleDeletionCurrent(
  db: Prisma.TransactionClient,
  scope: { workspaceId: string; planId: string },
  targets: LifecycleDeletionTarget[],
  postIds: string[],
  now: Date,
) {
  const plan = await db.crossPromotionPlan.findFirst({
    where: {
      id: scope.planId,
      workspaceId: scope.workspaceId,
      status: { in: ['SCHEDULED', 'ACTIVE'] },
    },
    select: { publicationPost: true, placementPostIds: true },
  });
  if (!plan)
    throw new ConflictException('The promotion changed before auto-deletion.');
  const mutation = await db.crossPromotionLegacyMutation.findFirst({
    where: {
      workspaceId: scope.workspaceId,
      planId: scope.planId,
      status: { in: ['RUNNING', 'UNKNOWN'] },
    },
    select: { id: true },
  });
  if (mutation)
    throw new ConflictException(
      'An explicit promotion mutation is awaiting confirmation.',
    );
  const published = await db.telegramManagedPost.findMany({
    where: {
      workspaceId: scope.workspaceId,
      id: { in: postIds },
      status: 'PUBLISHED',
      telegramRemoteStatus: 'PUBLISHED',
    },
    select: {
      id: true,
      telegramChannelId: true,
      scheduledAt: true,
      publishedAt: true,
      telegramMessageIds: true,
    },
  });
  const links = plan.placementPostIds as unknown as ScheduledPost[];
  const post = plan.publicationPost as CrossPromotionPlacementPost;
  const configured = post.publisherPublications?.length
    ? post.publisherPublications.flatMap((item) =>
        item.placements.map((slot) => ({ ...slot, publicationId: item.id })),
      )
    : (post.publisherPlacements ?? []).map((slot) => ({
        ...slot,
        publicationId: null,
      }));
  for (const id of postIds) {
    const target = targets.find((item) => item.postId === id);
    const link = links.find((item) => item.managedPostId === id);
    const actual = published.find((item) => item.id === id);
    const slot = configured.find(
      (item) =>
        item.telegramChannelId === target?.channelId &&
        (item.publicationId ?? null) === target?.publicationId,
    );
    if (
      !target ||
      !link ||
      !actual ||
      !slot ||
      link.telegramChannelId !== target.channelId ||
      (link.publicationId ?? null) !== target.publicationId ||
      actual.telegramChannelId !== target.channelId ||
      (actual.scheduledAt &&
        +actual.scheduledAt !== Date.parse(target.scheduledAt)) ||
      !actual.publishedAt ||
      !target.publishedAt ||
      +actual.publishedAt !== Date.parse(target.publishedAt) ||
      Date.parse(slot.scheduledAt) !== Date.parse(target.scheduledAt) ||
      Date.parse(slot.deleteAt ?? '') !== Date.parse(target.deleteAt) ||
      Date.parse(target.deleteAt) > +now ||
      JSON.stringify(actual.telegramMessageIds) !==
        JSON.stringify(target.messageIds) ||
      !target.messageIds.length
    )
      throw new ConflictException(
        'The due publication changed before auto-deletion.',
      );
  }
}

/** The plan lock is held only while the exact irrevocable deletion intent is saved. */
export async function admitLifecycleDeletion(
  db: Prisma.TransactionClient,
  scope: { workspaceId: string; planId: string },
  targets: LifecycleDeletionTarget[],
  postIds: string[],
) {
  await db.$executeRaw`SET LOCAL lock_timeout='100ms'`;
  const locked = await db.$queryRaw<
    { id: string }[]
  >`SELECT id FROM "CrossPromotionPlan" WHERE id=${scope.planId} AND "workspaceId"=${scope.workspaceId} FOR UPDATE`;
  if (!locked.length)
    throw new ConflictException('Promotion no longer exists.');
  const now = await readTelegramImportClock(db);
  await assertLifecycleDeletionCurrent(db, scope, targets, postIds, now);
  const existing = await db.crossPromotionLifecycleDeletion.findMany({
    where: { ...scope, postId: { in: postIds } },
  });
  const selected = targets.filter((target) => postIds.includes(target.postId));
  for (const target of selected) {
    const intent = existing.find((row) => row.postId === target.postId);
    if (
      intent &&
      stableCrossPromotionJson(intent.target) !==
        stableCrossPromotionJson(target)
    )
      throw new ConflictException('A previous deletion awaits confirmation.');
  }
  await db.crossPromotionLifecycleDeletion.createMany({
    data: selected
      .filter((target) => !existing.some((row) => row.postId === target.postId))
      .map((target) => ({
        ...scope,
        postId: target.postId,
        target,
        admittedAt: now,
      })),
    skipDuplicates: true,
  });
}

/** Reconcile only an exact local deletion projection. Uncertain effects retain their fence. */
export async function releaseConfirmedLifecycleDeletions(
  db: Prisma.TransactionClient,
  scope: { workspaceId: string; planId: string },
) {
  const intents = await db.crossPromotionLifecycleDeletion.findMany({
    where: scope,
  });
  if (!intents.length) return;
  const posts = await db.telegramManagedPost.findMany({
    where: {
      workspaceId: scope.workspaceId,
      id: { in: intents.map((row) => row.postId) },
      status: 'PUBLISHED',
      telegramRemoteStatus: 'AUTO_DELETED',
    },
    select: {
      id: true,
      publishedAt: true,
      telegramChannelId: true,
      telegramMessageIds: true,
    },
  });
  const confirmed = intents.filter((intent) => {
    const target = intent.target as unknown as LifecycleDeletionTarget;
    return posts.some(
      (post) =>
        post.id === target.postId &&
        post.telegramChannelId === target.channelId &&
        post.publishedAt?.toISOString() === target.publishedAt &&
        JSON.stringify(post.telegramMessageIds) ===
          JSON.stringify(target.messageIds),
    );
  });
  if (confirmed.length)
    await db.crossPromotionLifecycleDeletion.deleteMany({
      where: {
        ...scope,
        OR: confirmed.map((row) => ({
          postId: row.postId,
          admittedAt: row.admittedAt,
        })),
      },
    });
}

export async function assertNoPendingLifecycleDeletion(
  db: Prisma.TransactionClient,
  scope: { workspaceId: string; planId: string },
) {
  await releaseConfirmedLifecycleDeletions(db, scope);
  if (
    await db.crossPromotionLifecycleDeletion.findFirst({
      where: scope,
      select: { postId: true },
    })
  )
    throw new ConflictException(
      'A promotion deletion is awaiting confirmation.',
    );
}

export function persistLifecycleDeletion(
  prisma: PrismaService,
  tx: Prisma.TransactionClient | undefined,
  scope: { workspaceId: string; planId: string },
  targets: LifecycleDeletionTarget[],
  ids: string[],
) {
  return tx
    ? admitLifecycleDeletion(tx, scope, targets, ids)
    : prisma.$transaction((db) =>
        admitLifecycleDeletion(db, scope, targets, ids),
      );
}
