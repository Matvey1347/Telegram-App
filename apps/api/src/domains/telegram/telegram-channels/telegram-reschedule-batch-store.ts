import { randomUUID } from 'node:crypto';
import type {
  Prisma,
  TelegramManagedPost,
  TelegramManagedPostRescheduleBatchOperation as Batch,
  TelegramManagedPostRescheduleBatchItem as Item,
  TelegramRescheduleItemStatus,
} from '@prisma/client';
import type {
  RescheduleChannelScheduledPostProgress,
  TelegramRescheduleBatchOperation,
} from '@telegram-system/shared';
import type { DbDueSample } from '../../../common/db-due-sample';
import { readTelegramImportClock } from './telegram-import-operation-time';

export type BatchRescheduleClaim = Batch;
export const BATCH_RESCHEDULE_CHUNK = 100;
export const BATCH_RESCHEDULE_OWNER_PREFIX = 'reschedule:batch-command:';
export const batchRescheduleOwner = (id: string) =>
  `${BATCH_RESCHEDULE_OWNER_PREFIX}${id}`;
export class BatchRescheduleClaimLost extends Error {}
export class BatchRescheduleScopeChanged extends Error {}
export type BatchRescheduleStage =
  RescheduleChannelScheduledPostProgress['stage'];
export type BatchRescheduleItemFence = {
  owner: string;
  reconcileOnly?: boolean;
  signal: AbortSignal;
  assertActive(tx: Prisma.TransactionClient): Promise<void>;
  afterPersist(
    tx: Prisma.TransactionClient,
    stage: BatchRescheduleStage,
  ): Promise<void>;
};
export type BatchRescheduleExecution = {
  expectedSenders: ReadonlyMap<string, string>;
  beforePost(
    post: TelegramManagedPost,
  ): Promise<BatchRescheduleItemFence | undefined>;
  afterOutcome(
    postId: string,
    stage: BatchRescheduleStage,
    uncertain?: boolean,
  ): Promise<void>;
};

export function batchItemOriginal(item: Item, post: TelegramManagedPost) {
  return (
    post.id === item.postId &&
    post.status === 'SCHEDULED' &&
    +post.updatedAt === +item.expectedRevision &&
    (post.scheduledAt?.getTime() ?? null) ===
      (item.originalScheduledAt?.getTime() ?? null) &&
    post.scheduleMode === item.scheduleMode &&
    post.sourceId === item.sourceId &&
    JSON.stringify(post.telegramScheduledMessageIds) ===
      JSON.stringify(item.oldMessageIds)
  );
}

export async function nextBatchRescheduleDue(db: Prisma.TransactionClient) {
  const [row] = await db.$queryRaw<DbDueSample[]>`
    SELECT "dueAt", clock_timestamp() AT TIME ZONE 'UTC' AS "dbNow"
    FROM "TelegramManagedPostRescheduleBatchOperation"
    WHERE status IN ('PENDING','RUNNING') AND "dueAt" IS NOT NULL ORDER BY "dueAt", id LIMIT 1`;
  return row ?? null;
}

export async function claimBatchReschedule(db: Prisma.TransactionClient) {
  const [row] = await db.$queryRaw<Batch[]>`
    WITH candidate AS (
      SELECT id FROM "TelegramManagedPostRescheduleBatchOperation"
      WHERE status IN ('PENDING','RUNNING') AND "dueAt" <= statement_timestamp() AT TIME ZONE 'UTC'
      ORDER BY "dueAt", id LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    UPDATE "TelegramManagedPostRescheduleBatchOperation" batch
    SET status = 'RUNNING', "claimToken" = ${randomUUID()}, "dueAt" = (clock_timestamp() AT TIME ZONE 'UTC') + INTERVAL '120 seconds',
        "updatedAt" = clock_timestamp() AT TIME ZONE 'UTC'
    FROM candidate WHERE batch.id = candidate.id RETURNING batch.*`;
  return row ?? null;
}

export async function assertBatchRescheduleClaim(
  tx: Prisma.TransactionClient,
  row: Batch,
  verifyScope = true,
) {
  const [current] = await tx.$queryRaw<Array<{ dueAt: Date }>>`
    SELECT "dueAt" FROM "TelegramManagedPostRescheduleBatchOperation"
    WHERE id = ${row.id} AND "claimToken" = ${row.claimToken} AND status = 'RUNNING' FOR UPDATE`;
  const now = await readTelegramImportClock(tx);
  if (!current?.dueAt || current.dueAt <= now)
    throw new BatchRescheduleClaimLost();
  if (verifyScope) {
    const [scope] = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT channel.id FROM "TelegramChannel" channel JOIN "WorkspaceMember" member ON member."workspaceId" = channel."workspaceId"
      WHERE channel.id = ${row.channelId} AND channel."workspaceId" = ${row.workspaceId} AND channel."isActive" AND channel."archivedAt" IS NULL
        AND channel."telegramChatId" IS NOT DISTINCT FROM ${row.telegramChatId} AND member."userId" = ${row.actorUserId}
      FOR SHARE OF channel, member`;
    if (!scope) throw new BatchRescheduleScopeChanged();
  }
  return now;
}

export async function assertBatchRescheduleItem(
  tx: Prisma.TransactionClient,
  row: Batch,
  item: Item,
) {
  await assertBatchRescheduleClaim(tx, row);
  const live = await tx.telegramManagedPostRescheduleBatchItem.findFirst({
    where: { id: item.id, operationId: row.id, status: 'RUNNING' },
    select: { id: true },
  });
  if (!live) throw new BatchRescheduleClaimLost();
  if (item.scheduleMode === 'TELEGRAM_NATIVE') {
    if (!item.sourceId || !item.telegramUserId || !row.telegramChatId)
      throw new BatchRescheduleScopeChanged();
    const [account] = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "TelegramUserAccountIntegration" WHERE id = ${item.sourceId} AND "workspaceId" = ${row.workspaceId}
        AND "telegramUserId" = ${item.telegramUserId} AND "isActive" AND status = 'connected' FOR SHARE`;
    if (!account) throw new BatchRescheduleScopeChanged();
  }
}

export async function checkpointBatchRescheduleItem(
  tx: Prisma.TransactionClient,
  row: Batch,
  item: Item,
  stage: BatchRescheduleStage,
  uncertain = false,
) {
  await assertBatchRescheduleClaim(tx, row, false);
  const current = await tx.telegramManagedPostRescheduleBatchItem.findFirst({
    where: {
      id: item.id,
      operationId: row.id,
      status: { in: ['PENDING', 'RUNNING'] },
    },
    select: { id: true },
  });
  if (!current) return;
  const post = await tx.telegramManagedPost.findFirst({
    where: {
      id: item.postId,
      workspaceId: row.workspaceId,
      telegramChannelId: row.channelId,
    },
    select: {
      updatedAt: true,
      scheduledAt: true,
      status: true,
      telegramScheduledMessageIds: true,
      telegramMessageIds: true,
      sourceId: true,
      telegramRemoteStatus: true,
      scheduleMode: true,
      nativeRecovery: {
        select: {
          status: true,
          scheduledAt: true,
          sourceId: true,
          newMessageIds: true,
        },
      },
    },
  });
  let status: TelegramRescheduleItemStatus = uncertain
    ? 'UNKNOWN'
    : stage === 'FAILED'
      ? 'FAILED'
      : 'SUCCESS';
  if (status === 'SUCCESS') {
    if (
      stage === 'LOCAL_SCHEDULE_PRESERVED' ||
      stage === 'NATIVE_SCHEDULE_PRESERVED'
    ) {
      if (
        !post ||
        +post.updatedAt !== +item.expectedRevision ||
        post.status !== 'SCHEDULED' ||
        post.scheduleMode !== item.scheduleMode ||
        (post.scheduledAt?.getTime() ?? null) !==
          (item.originalScheduledAt?.getTime() ?? null) ||
        post.sourceId !== item.sourceId ||
        JSON.stringify(post.telegramScheduledMessageIds) !==
          JSON.stringify(item.oldMessageIds)
      ) {
        status = 'FAILED';
        stage = 'FAILED';
      }
    } else if (stage === 'RESCHEDULED') {
      const ack = post?.nativeRecovery;
      if (
        !post ||
        post.status !== 'SCHEDULED' ||
        post.telegramRemoteStatus !== 'SCHEDULED' ||
        !post.scheduledAt ||
        post.sourceId !== item.sourceId ||
        ack?.status !== 'ACKED' ||
        ack.sourceId !== item.sourceId ||
        +ack.scheduledAt !== +post.scheduledAt ||
        !ack.newMessageIds.length ||
        JSON.stringify(ack.newMessageIds) !==
          JSON.stringify(post.telegramScheduledMessageIds)
      )
        throw new BatchRescheduleScopeChanged();
    } else if (
      stage === 'ALREADY_PUBLISHED'
        ? post?.status !== 'PUBLISHED' || !post.telegramMessageIds.length
        : stage === 'DRAFTED'
          ? post?.status !== 'DRAFT' || post.scheduledAt !== null
          : true
    ) {
      throw new BatchRescheduleScopeChanged();
    }
  }
  await tx.telegramManagedPostRescheduleBatchItem.updateMany({
    where: {
      id: item.id,
      operationId: row.id,
      status: { in: ['PENDING', 'RUNNING'] },
    },
    data: {
      status,
      resultStage: stage,
      ...(status === 'SUCCESS' && post
        ? {
            resultRevision: post.updatedAt,
            resultScheduledAt: post.scheduledAt,
            resultMessageIds:
              post.status === 'PUBLISHED'
                ? post.telegramMessageIds
                : post.telegramScheduledMessageIds,
          }
        : {
            errorCode: uncertain
              ? 'REMOTE_UNCERTAIN'
              : 'ORIGINAL_SCHEDULE_UNAVAILABLE',
          }),
    },
  });
}

export async function recoverBatchRescheduleItems(
  tx: Prisma.TransactionClient,
  row: Batch,
) {
  await assertBatchRescheduleClaim(tx, row, false);
  // Retry only an interrupted item with its untouched original snapshot and
  // no active claim, schedule admission or remote generation evidence.
  await tx.$executeRaw`
    UPDATE "TelegramManagedPostRescheduleBatchItem" item SET status = 'PENDING'
    FROM "TelegramManagedPost" post
    WHERE item."operationId" = ${row.id} AND item.status = 'RUNNING' AND post.id = item."postId"
      AND post."workspaceId" = ${row.workspaceId} AND post."telegramChannelId" = ${row.channelId}
      AND post.status = 'SCHEDULED' AND post."updatedAt" = item."expectedRevision"
      AND post."scheduledAt" IS NOT DISTINCT FROM item."originalScheduledAt" AND post."scheduleMode" IS NOT DISTINCT FROM item."scheduleMode"
      AND post."sourceId" IS NOT DISTINCT FROM item."sourceId" AND post."telegramScheduledMessageIds" = item."oldMessageIds"
      AND post."deliveryClaimOwner" IS NULL
      AND NOT EXISTS (SELECT 1 FROM "TelegramManagedPostScheduleAdmission" admission WHERE admission."postId" = post.id)
      AND NOT EXISTS (SELECT 1 FROM "TelegramManagedPostNativeRecovery" recovery WHERE recovery."postId" = post.id AND recovery.owner = ${BATCH_RESCHEDULE_OWNER_PREFIX} || item.id)`;
  await tx.telegramManagedPostRescheduleBatchItem.updateMany({
    where: { operationId: row.id, status: 'RUNNING' },
    data: {
      status: 'UNKNOWN',
      resultStage: 'FAILED',
      errorCode: 'REMOTE_UNCERTAIN',
    },
  });
}

export async function batchRescheduleReadModels(
  db: Prisma.TransactionClient,
  rows: Batch[],
  includeItems = false,
  offset = 0,
): Promise<TelegramRescheduleBatchOperation[]> {
  if (!rows.length) return [];
  const ids = rows.map((row) => row.id);
  const counts = await db.telegramManagedPostRescheduleBatchItem.groupBy({
    by: ['operationId', 'status', 'resultStage'],
    where: { operationId: { in: ids } },
    _count: { _all: true },
  });
  const items =
    includeItems && ids.length === 1
      ? await db.telegramManagedPostRescheduleBatchItem.findMany({
          where: { operationId: ids[0] },
          orderBy: { position: 'asc' },
          skip: offset,
          take: 100,
        })
      : [];
  const byBatch = new Map<
    string,
    Partial<Record<TelegramRescheduleItemStatus, number>>
  >();
  for (const count of counts) {
    const map = byBatch.get(count.operationId) ?? {};
    map[count.status] = (map[count.status] ?? 0) + count._count._all;
    byBatch.set(count.operationId, map);
  }
  const stageCount = (id: string, stage: BatchRescheduleStage) =>
    counts
      .filter(
        (count) =>
          count.operationId === id &&
          count.status === 'SUCCESS' &&
          count.resultStage === stage,
      )
      .reduce((sum, count) => sum + count._count._all, 0);
  return rows.map((row) => {
    const count = byBatch.get(row.id) ?? {};
    const completed = row.total - (count.PENDING ?? 0) - (count.RUNNING ?? 0);
    return {
      id: row.id,
      channelId: row.channelId,
      clientCommandId: row.clientCommandId,
      status: row.status,
      total: row.total,
      completed,
      successful: count.SUCCESS ?? 0,
      failed: count.FAILED ?? 0,
      uncertain: count.UNKNOWN ?? 0,
      rescheduledCount: stageCount(row.id, 'RESCHEDULED'),
      returnedToDraftCount: stageCount(row.id, 'DRAFTED'),
      alreadyPublishedCount: stageCount(row.id, 'ALREADY_PUBLISHED'),
      locallyScheduledCount: stageCount(row.id, 'LOCAL_SCHEDULE_PRESERVED'),
      nativelyScheduledCount: stageCount(row.id, 'NATIVE_SCHEDULE_PRESERVED'),
      canCancel: row.status === 'PENDING' && !completed,
      items: items.map((item) => ({
        postId: item.postId,
        title: item.title,
        status: item.status,
        originalScheduledAt: item.originalScheduledAt?.toISOString() ?? null,
        originalMessageIds: item.oldMessageIds,
        resultScheduledAt: item.resultScheduledAt?.toISOString() ?? null,
        ...(item.resultRevision && {
          resultRevision: item.resultRevision.toISOString(),
        }),
        resultMessageIds: item.resultMessageIds,
        ...(item.resultStage && {
          resultStage: item.resultStage as BatchRescheduleStage,
        }),
        ...(item.errorCode && { errorCode: item.errorCode }),
      })),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  });
}
