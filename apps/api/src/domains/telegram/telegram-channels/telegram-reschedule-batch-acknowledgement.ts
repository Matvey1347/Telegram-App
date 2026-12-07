import type { Prisma, TelegramManagedPostNativeRecovery } from '@prisma/client';
import {
  BATCH_RESCHEDULE_OWNER_PREFIX,
  BatchRescheduleScopeChanged,
} from './telegram-reschedule-batch-store';

/** A late exact ACK can complete its original batch receipt without another send. */
export async function loadBatchAckProjection(
  tx: Prisma.TransactionClient,
  receipt: TelegramManagedPostNativeRecovery,
) {
  if (!receipt.owner.startsWith(BATCH_RESCHEDULE_OWNER_PREFIX)) return null;
  const item = await tx.telegramManagedPostRescheduleBatchItem.findFirst({
    where: {
      id: receipt.owner.slice(BATCH_RESCHEDULE_OWNER_PREFIX.length),
      postId: receipt.postId,
      status: { in: ['UNKNOWN', 'RUNNING'] },
      sourceId: receipt.sourceId,
      originalScheduledAt: receipt.originalScheduledAt,
      oldMessageIds: { equals: receipt.oldMessageIds },
      operation: {
        workspaceId: receipt.workspaceId,
        channelId: receipt.channelId,
      },
    },
    include: { operation: true },
  });
  if (
    !item?.telegramUserId ||
    !item.operation.telegramChatId ||
    !item.originalScheduledAt ||
    +item.originalScheduledAt !== +receipt.scheduledAt
  )
    throw new BatchRescheduleScopeChanged();
  const [identity] = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT channel.id FROM "TelegramChannel" channel JOIN "TelegramUserAccountIntegration" account ON account."workspaceId" = channel."workspaceId"
    WHERE channel.id = ${receipt.channelId} AND channel."workspaceId" = ${receipt.workspaceId} AND channel."telegramChatId" = ${item.operation.telegramChatId}
      AND channel."isActive" AND channel."archivedAt" IS NULL AND account.id = ${receipt.sourceId} AND account."telegramUserId" = ${item.telegramUserId}
      AND account."isActive" AND account.status = 'connected' FOR SHARE OF channel, account`;
  if (!identity) throw new BatchRescheduleScopeChanged();
  return item;
}

export async function finishBatchAckProjection(
  tx: Prisma.TransactionClient,
  item: NonNullable<Awaited<ReturnType<typeof loadBatchAckProjection>>>,
  receipt: TelegramManagedPostNativeRecovery,
) {
  const post = await tx.telegramManagedPost.findUniqueOrThrow({
    where: { id: receipt.postId },
    select: { updatedAt: true },
  });
  const saved = await tx.telegramManagedPostRescheduleBatchItem.updateMany({
    where: { id: item.id, operationId: item.operationId, status: item.status },
    data: {
      status: 'SUCCESS',
      resultStage: 'RESCHEDULED',
      resultScheduledAt: receipt.scheduledAt,
      resultMessageIds: receipt.newMessageIds,
      resultRevision: post.updatedAt,
      errorCode: null,
    },
  });
  if (saved.count !== 1) throw new BatchRescheduleScopeChanged();
  const groups = await tx.telegramManagedPostRescheduleBatchItem.groupBy({
    where: { operationId: item.operationId },
    by: ['status'],
    _count: { _all: true },
  });
  if (
    groups.some(
      (group) => group.status === 'PENDING' || group.status === 'RUNNING',
    )
  )
    return;
  const successful =
    groups.find((group) => group.status === 'SUCCESS')?._count._all ?? 0;
  await tx.telegramManagedPostRescheduleBatchOperation.updateMany({
    where: { id: item.operationId, status: { in: ['FAILED', 'PARTIAL'] } },
    data: {
      status: successful === item.operation.total ? 'SUCCESS' : 'PARTIAL',
    },
  });
}
