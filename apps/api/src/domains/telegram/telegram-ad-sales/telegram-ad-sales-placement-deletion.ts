import { BadRequestException, NotFoundException } from '@nestjs/common';
import { TelegramAdPlacementStatus, TelegramSourceType } from '@prisma/client';
import { completedAdvertisingPostUpdate } from '../telegram-channels/completed-advertising-managed-post';
import { adDeletionReadyWhere, adRemovalDueWhere } from '../../operations/scheduled-tasks/due-work-predicates';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { RetryPlacementDeletionDto } from './dto';
import { calculateAdPlacementDeleteAt } from './domain/sales-text';
import {
  isTelegramMessageAlreadyAbsent,
  resolveAdPlacementDeletionMessageIds,
  selectAdPlacementDeletionSource,
} from './domain/deletion-source';
import { withOwnPosts } from './telegram-ad-sales-own-posts';
import { holdPostForRemoval, releaseHeldPosts } from './telegram-ad-sales-sold-post';
import type { TelegramAdSalesOperations } from './telegram-ad-sales.service';

export async function deletePublishedPlacement(
  operations: Pick<
    TelegramAdSalesOperations,
    | 'deletePlacementMessagesWithMtproto'
    | 'getSaleDetails'
    | 'notifyAdDeletionDueWorkChanged'
    | 'prisma'
    | 'reconcilePlacementMetrics'
    | 'sourceAccessService'
    | 'telegramBotApiClient'
    | 'telegramChannelAccessService'
  >,
  workspaceId: string,
  placementId: string,
  /**
   * `dueAt` is given by the pass over due ads: the term can be moved after the
   * pass chose them, so it is read again right before Telegram is asked. An ad
   * that is no longer due stays, and the answer is null.
   */
  options: { notifyScheduler?: boolean; dueAt?: Date } = {},
) {
  const row = await operations.prisma.telegramAdSalePlacement.findFirst({
    where: { id: placementId, workspaceId },
    include: {
      managedPost: { include: { group: true } },
      telegramPost: true,
      telegramChannel: true,
    },
  });
  if (!row) throw new NotFoundException('Telegram ad sale placement not found');
  const placement = withOwnPosts(row);
  const messageIds = resolveAdPlacementDeletionMessageIds(placement);
  if (!messageIds.length) {
    throw new BadRequestException('Managed post has no published telegram messages');
  }
  // Persist the latest locally synchronized counters before the remote
  // message disappears. The TelegramPost and its snapshots remain stored.
  const metrics = await operations.reconcilePlacementMetrics(workspaceId, placement.id);
  const sources = await operations.sourceAccessService.sourcesForChannel(
    workspaceId,
    placement.telegramChannelId,
  );
  const selectedSource = selectAdPlacementDeletionSource(
    sources,
    placement.managedPost ?? {
      sourceType: null,
      sourceId: null,
      publishedAt: placement.publishedAt,
    },
  );
  if (!selectedSource) {
    throw new BadRequestException('No connected source can delete this placement');
  }
  // Asked right before Telegram is, until the first message is gone.
  const { dueAt } = options;
  const wasMoved = async () =>
    dueAt !== undefined &&
    !(await operations.prisma.telegramAdSalePlacement.findFirst({
      where: { id: placementId, workspaceId, ...adRemovalDueWhere(dueAt) },
      select: { id: true },
    }));

  if (selectedSource.sourceType === TelegramSourceType.MTPROTO) {
    if (await wasMoved()) return null;
    const asked = await operations.deletePlacementMessagesWithMtproto(
      workspaceId,
      placement.telegramChannel,
      selectedSource.sourceId,
      messageIds,
      ...(dueAt ? [wasMoved] : []),
    );
    if (asked === false) return null;
  } else {
    const token = await operations.telegramChannelAccessService.botTokenForSource(
      workspaceId,
      selectedSource.sourceId,
    );
    if (!placement.telegramChannel.telegramChatId) {
      throw new BadRequestException('Channel has no Telegram chat id');
    }
    if (await wasMoved()) return null;
    let started = false;
    try {
      for (const messageId of messageIds) {
        await operations.telegramBotApiClient.deleteMessage(token, {
          chat_id: placement.telegramChannel.telegramChatId,
          message_id: Number(messageId),
        });
        started = true;
      }
    } catch (botError) {
      if (!isTelegramMessageAlreadyAbsent(botError)) {
        const mtprotoFallback = sources.find(
          (source) =>
            source.sourceType === TelegramSourceType.MTPROTO && source.permissions.canDeleteMessages,
        );
        if (!mtprotoFallback) {
          throw new BadRequestException(
            `Telegram could not delete the post: ${botError instanceof Error ? botError.message : 'Bot API request failed'}`,
          );
        }
        if (!started && (await wasMoved())) return null;
        const asked = await operations.deletePlacementMessagesWithMtproto(
          workspaceId,
          placement.telegramChannel,
          mtprotoFallback.sourceId,
          messageIds,
          ...(dueAt && !started ? [wasMoved] : []),
        );
        if (asked === false) return null;
      }
    }
  }

  await operations.prisma.$transaction([
    operations.prisma.telegramAdSalePlacement.update({
      where: { id: placement.id },
      data: {
        deletedAt: new Date(),
        status: TelegramAdPlacementStatus.COMPLETED,
        completedAt: new Date(),
        lastDeletionAttemptAt: new Date(),
        lastDeletionError: null,
        actualViews24h: metrics.actualViews24h,
        actualViews48h: metrics.actualViews48h,
        actualViewsFinal: metrics.actualViewsFinal,
        actualReactionsFinal: metrics.actualReactionsFinal,
        actualCpm: metrics.actualCpm,
      },
    }),
    ...(placement.managedPost
      ? [
          // A post that left meanwhile is not the one that was removed, even
          // when it came back. After the placement, as everybody locks them.
          operations.prisma.telegramManagedPost.updateMany({
            where: {
              id: placement.managedPost.id,
              workspaceId,
              telegramChannelId: placement.telegramChannelId,
              adSalePlacements: { some: { id: placement.id } },
            },
            data: completedAdvertisingPostUpdate(placement, new Date()),
          }),
        ]
      : []),
  ]);
  if (options.notifyScheduler !== false) {
    operations.notifyAdDeletionDueWorkChanged();
  }
  return operations.getSaleDetails(workspaceId, placement.telegramAdSaleId);
}

/** False when `wasMoved` stopped the deletion before Telegram was asked. */
export async function deletePlacementMessagesWithMtproto(
  operations: Pick<TelegramAdSalesOperations, 'encryptionService' | 'mtprotoClient' | 'prisma'>,
  workspaceId: string,
  channel: {
    telegramChatId: string | null;
    username: string | null;
    telegramAccessHash: string | null;
  },
  sourceId: string,
  messageIds: string[],
  wasMoved: () => Promise<boolean> = () => Promise.resolve(false),
) {
  const account = await operations.prisma.telegramUserAccountIntegration.findFirst({
    where: { id: sourceId, workspaceId, isActive: true },
  });
  if (!account?.sessionEncrypted) {
    throw new BadRequestException('MTProto source is not connected');
  }
  const apiHash = operations.encryptionService.decrypt({
    encrypted: account.apiHashEncrypted,
    iv: account.apiHashIv,
    authTag: account.apiHashAuthTag,
  });
  const session = operations.encryptionService.decrypt({
    encrypted: account.sessionEncrypted,
    iv: account.sessionIv ?? '',
    authTag: account.sessionAuthTag ?? '',
  });
  try {
    const gone = await operations.mtprotoClient.deletePublishedMessages({
      apiId: account.apiId,
      apiHash,
      session,
      channel,
      messageIds,
      keep: async (asked) => ((await wasMoved()) ? [] : asked),
    });
    return gone.length > 0;
  } catch (error) {
    if (!isTelegramMessageAlreadyAbsent(error)) throw error;
    return true;
  }
}

export async function retryDeletion(
  operations: Pick<
    TelegramAdSalesOperations,
    | 'deletePublishedPlacement'
    | 'ensurePlacementBelongsToSale'
    | 'getSale'
    | 'notifyAdDeletionDueWorkChanged'
    | 'prisma'
    | 'workspace'
  >,
  userId: string,
  saleId: string,
  placementId: string,
  _dto: RetryPlacementDeletionDto,
) {
  const workspaceId = await operations.workspace(userId);
  const placement = await operations.ensurePlacementBelongsToSale(workspaceId, saleId, placementId);
  if (placement.isPermanentSnapshot) {
    throw new BadRequestException('Permanent placement cannot use automatic deletion retry');
  }
  const hold = await holdPostForRemoval(operations.prisma, { workspaceId, placementId }, placement);
  try {
    await operations.deletePublishedPlacement(workspaceId, placement.id);
  } catch (error) {
    await operations.prisma.telegramAdSalePlacement.updateMany({
      where: { id: placement.id, lastDeletionAttemptAt: hold.since },
      data: {
        lastDeletionAttemptAt: new Date(),
        lastDeletionError: error instanceof Error ? error.message : 'Deletion failed',
      },
    });
    operations.notifyAdDeletionDueWorkChanged();
    throw error;
  }
  return operations.getSale(userId, saleId);
}

export async function processDueDeletionBatch(
  operations: Pick<
    TelegramAdSalesOperations,
    'deletePublishedPlacement' | 'notifyAdDeletionDueWorkChanged' | 'prisma'
  >,
  limit = 20,
) {
  const now = new Date();
  const items = await operations.prisma.telegramAdSalePlacement.findMany({
    where: adDeletionReadyWhere(now),
    orderBy: { plannedDeleteAt: 'asc' },
    take: Math.max(1, Math.min(100, limit)),
    select: {
      id: true,
      workspaceId: true,
      scheduledAt: true,
      publishedAt: true,
      plannedDeleteAt: true,
      deleteAfterHoursSnapshot: true,
      isPermanentSnapshot: true,
      lastDeletionAttemptAt: true,
      lastDeletionError: true,
      updatedAt: true,
    },
  });
  let processed = 0;
  let failed = 0;
  let deferred = 0;
  for (const item of items) {
    // An ad that was cancelled or prolonged since it was read is not removed: its
    // post may be sold again. The mark holds the post until the end.
    const since = new Date();
    const { count: marked } = await operations.prisma.telegramAdSalePlacement.updateMany({
      where: { id: item.id, workspaceId: item.workspaceId, ...adDeletionReadyWhere(now) },
      data: { lastDeletionAttemptAt: since, lastDeletionError: null },
    });
    if (!marked) {
      deferred += 1;
      continue;
    }
    const { lastDeletionAttemptAt, lastDeletionError, updatedAt } = item;
    const release = () =>
      releaseHeldPosts(operations.prisma, [
        { placementId: item.id, since, before: { lastDeletionAttemptAt, lastDeletionError }, updatedAt },
      ]);
    const stillDue = {
      id: item.id,
      workspaceId: item.workspaceId,
      lastDeletionAttemptAt: since,
      ...adRemovalDueWhere(now),
    };
    try {
      const effectivePlannedDeleteAt = calculateAdPlacementDeleteAt({
        scheduledAt: item.scheduledAt,
        publishedAt: item.publishedAt,
        deleteAfterHoursSnapshot: item.deleteAfterHoursSnapshot,
        isPermanentSnapshot: item.isPermanentSnapshot,
      });
      if (effectivePlannedDeleteAt && effectivePlannedDeleteAt > now) {
        const { count } = await operations.prisma.telegramAdSalePlacement.updateMany({
          where: stillDue,
          data: {
            plannedDeleteAt: effectivePlannedDeleteAt,
            lastDeletionAttemptAt: null,
            lastDeletionError: null,
          },
        });
        if (!count) await release();
        deferred += 1;
        continue;
      }
      const deleted = await operations.deletePublishedPlacement(item.workspaceId, item.id, {
        notifyScheduler: false,
        dueAt: now,
      });
      if (deleted) processed += 1;
      else {
        await release();
        deferred += 1;
      }
    } catch (error) {
      // A term moved meanwhile leaves nothing to retry, so nothing failed.
      const { count } = await operations.prisma.telegramAdSalePlacement.updateMany({
        where: stillDue,
        data: {
          lastDeletionAttemptAt: new Date(),
          lastDeletionError: error instanceof Error ? error.message : 'Deletion failed',
        },
      });
      if (count) failed += 1;
      else {
        await release();
        deferred += 1;
      }
    }
  }
  if (processed || failed || deferred) operations.notifyAdDeletionDueWorkChanged();
  return { processed, failed };
}

export function notifyAdDeletionDueWorkChanged(_operations: unknown) {
  notifyScheduledTaskDueWorkChanged('telegram_ad_sales.due_deletions');
}
