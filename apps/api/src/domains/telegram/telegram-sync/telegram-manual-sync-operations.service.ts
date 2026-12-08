import { isLocalTelegramBotRuntime } from '../../../config/deployment-config';
import { ServiceUnavailableException } from '@nestjs/common';
import { wakeAfterDurableAdmission } from '../../../common/wake-after-durable-admission';
import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, TelegramManualSyncTargetStatus } from '@prisma/client';
import type {
  TelegramManualSyncOperation,
  TelegramManualSyncOperationSummary,
  TelegramManualSyncTarget,
} from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  admitManualSync,
  cancelManualSync,
  manualSyncOperationSelect,
  manualSyncTargetSelect,
  type ManualSyncAdmission,
  type ManualSyncScope,
} from './telegram-manual-sync-operation.store';
import { TelegramManualSyncWorker } from './telegram-manual-sync-worker.service';

type OperationRow = Prisma.TelegramManualSyncOperationGetPayload<{
  select: typeof manualSyncOperationSelect;
}>;
type TargetRow = Prisma.TelegramManualSyncTargetGetPayload<{
  select: typeof manualSyncTargetSelect;
}>;
type Counts = Record<TelegramManualSyncTargetStatus, number>;
const ACTIVE: TelegramManualSyncTargetStatus[] = ['PENDING', 'RUNNING'];
const HISTORY_LIMIT = 20;

function emptyCounts(): Counts {
  return {
    PENDING: 0,
    RUNNING: 0,
    SUCCESS: 0,
    PARTIAL: 0,
    FAILED: 0,
    CANCELLED: 0,
  };
}

function summary(
  row: OperationRow,
  counts: Counts,
  targetUpdatedAt: Date,
): TelegramManualSyncOperationSummary {
  const active = counts.PENDING + counts.RUNNING > 0;
  const completed =
    counts.SUCCESS + counts.PARTIAL + counts.FAILED + counts.CANCELLED;
  const status = active
    ? counts.RUNNING || completed
      ? 'RUNNING'
      : 'PENDING'
    : row.cancelledAt || counts.CANCELLED > 0
      ? 'CANCELLED'
      : counts.PARTIAL || (counts.SUCCESS && counts.FAILED)
        ? 'PARTIAL'
        : counts.FAILED
          ? 'FAILED'
          : 'SUCCESS';
  return {
    id: row.id,
    clientCommandId: row.clientCommandId,
    scope: row.scope,
    section: row.section,
    ...(row.section === 'SELECTION' && {
      sections: row.selectedSections.filter(
        (
          value,
        ): value is import('@telegram-system/shared').TelegramManualSyncStage =>
          [
            'PUBLIC_INFO',
            'BROADCAST_STATS',
            'POST_METRICS',
            'HISTORICAL_POSTS',
            'AUDIENCE_SNAPSHOT',
            'INVITE_LINKS',
            'MANAGED_POSTS',
            'OLDER_METRICS',
          ].includes(value),
      ),
    }),
    channelId: row.requestedChannelId,
    ...(row.saveSelection && {
      saveSelection: true,
      ...(row.requestedPostLimit !== null && {
        postLimit: row.requestedPostLimit,
      }),
    }),
    acceptedAt: row.acceptedAt.toISOString(),
    updatedAt: new Date(
      Math.max(
        row.acceptedAt.getTime(),
        row.cancelledAt?.getTime() ?? 0,
        targetUpdatedAt.getTime(),
      ),
    ).toISOString(),
    status,
    total: completed + counts.PENDING + counts.RUNNING,
    completed,
    active,
    successful: counts.SUCCESS,
    partial: counts.PARTIAL,
    failed: counts.FAILED,
    cancelled: counts.CANCELLED,
  };
}

function target(row: TargetRow): TelegramManualSyncTarget {
  const result =
    row.result && typeof row.result === 'object' && !Array.isArray(row.result)
      ? row.result
      : undefined;
  return {
    id: row.id,
    channelId: row.channelId,
    channelTitle: row.channelTitle,
    ...(row.section !== 'PUBLIC_INFO_AND_STATS' &&
      row.section !== 'SELECTION' && { section: row.section }),
    status: row.status,
    subscribersCount:
      typeof result?.subscribersCount === 'number'
        ? result.subscribersCount
        : null,
    reason: typeof result?.reason === 'string' ? result.reason : null,
    pointsUpserted:
      typeof result?.pointsUpserted === 'number' ? result.pointsUpserted : null,
    ...(row.section === 'INVITE_LINKS' && {
      processedLinks:
        typeof result?.processedLinks === 'number'
          ? result.processedLinks
          : null,
      importedLinks:
        typeof result?.importedLinks === 'number' ? result.importedLinks : null,
      updatedLinks:
        typeof result?.updatedLinks === 'number' ? result.updatedLinks : null,
      missingLinks:
        typeof result?.missingLinks === 'number' ? result.missingLinks : null,
    }),
    ...(row.section === 'POST_METRICS' ||
    row.section === 'OLDER_METRICS' ||
    row.section === 'AUDIENCE_SNAPSHOT' ||
    row.section === 'MANAGED_POSTS'
      ? {
          processedPosts:
            typeof result?.processedPosts === 'number'
              ? result.processedPosts
              : null,
          changedPosts:
            typeof result?.changedPosts === 'number'
              ? result.changedPosts
              : null,
          snapshotsCreated:
            typeof result?.snapshotsCreated === 'number'
              ? result.snapshotsCreated
              : null,
          imageUrlsFailed:
            typeof result?.imageUrlsFailed === 'number'
              ? result.imageUrlsFailed
              : null,
        }
      : {}),
  };
}

@Injectable()
export class TelegramManualSyncOperationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly worker: TelegramManualSyncWorker,
  ) {}

  async admit(scope: ManualSyncScope, input: ManualSyncAdmission) {
    if (isLocalTelegramBotRuntime())
      throw new ServiceUnavailableException(
        'The local Telegram bot runtime cannot admit remote background operations.',
      );
    const id = await wakeAfterDurableAdmission(
      () => admitManualSync(this.prisma, scope, input),
      () => this.worker.wake(),
    );
    return this.detail(scope, id);
  }

  async list(
    scope: ManualSyncScope,
  ): Promise<TelegramManualSyncOperationSummary[]> {
    const active = await this.prisma.telegramManualSyncOperation.findMany({
      where: { ...scope, targets: { some: { status: { in: ACTIVE } } } },
      orderBy: [{ acceptedAt: 'desc' }, { id: 'desc' }],
      take: HISTORY_LIMIT,
      select: manualSyncOperationSelect,
    });
    const recent =
      active.length < HISTORY_LIMIT
        ? await this.prisma.telegramManualSyncOperation.findMany({
            where: { ...scope, id: { notIn: active.map(({ id }) => id) } },
            orderBy: [{ acceptedAt: 'desc' }, { id: 'desc' }],
            take: HISTORY_LIMIT - active.length,
            select: manualSyncOperationSelect,
          })
        : [];
    const rows = [...active, ...recent];
    if (!rows.length) return [];
    const grouped = await this.prisma.telegramManualSyncTarget.groupBy({
      by: ['operationId', 'status'],
      where: { operationId: { in: rows.map(({ id }) => id) } },
      _count: { _all: true },
      _max: { updatedAt: true },
    });
    const byId = new Map(
      rows.map((row) => [
        row.id,
        { counts: emptyCounts(), updatedAt: row.acceptedAt },
      ]),
    );
    for (const group of grouped) {
      const data = byId.get(group.operationId)!;
      data.counts[group.status] = group._count._all;
      if (group._max.updatedAt && group._max.updatedAt > data.updatedAt)
        data.updatedAt = group._max.updatedAt;
    }
    return rows.map((row) => {
      const data = byId.get(row.id)!;
      return summary(row, data.counts, data.updatedAt);
    });
  }

  async detail(
    scope: ManualSyncScope,
    id: string,
  ): Promise<TelegramManualSyncOperation> {
    const row = await this.prisma.telegramManualSyncOperation.findFirst({
      where: { ...scope, id },
      select: {
        ...manualSyncOperationSelect,
        targets: {
          select: manualSyncTargetSelect,
          orderBy: [{ channelTitle: 'asc' }, { id: 'asc' }],
        },
      },
    });
    if (!row)
      throw new NotFoundException('Manual synchronization operation not found');
    const counts = emptyCounts();
    let updatedAt = row.acceptedAt;
    for (const item of row.targets) {
      counts[item.status]++;
      if (item.updatedAt > updatedAt) updatedAt = item.updatedAt;
    }
    return {
      ...summary(row, counts, updatedAt),
      targets: row.targets.map(target),
    };
  }

  async cancel(scope: ManualSyncScope, id: string) {
    await cancelManualSync(this.prisma, scope, id);
    this.worker.wake();
    return this.detail(scope, id);
  }
}
