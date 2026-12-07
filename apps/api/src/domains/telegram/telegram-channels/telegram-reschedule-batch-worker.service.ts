import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ContextIdFactory, ModuleRef } from '@nestjs/core';
import type {
  Prisma,
  TelegramManagedPostRescheduleBatchItem as Item,
} from '@prisma/client';
import { isLocalTelegramBotRuntime } from '../../../config/deployment-config';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramImportDueWorker } from './telegram-import-due-worker';
import { TelegramManagedPostReschedulerService } from './telegram-managed-post-rescheduler.service';
import {
  assertBatchRescheduleClaim,
  assertBatchRescheduleItem,
  batchItemOriginal,
  batchRescheduleOwner,
  BATCH_RESCHEDULE_CHUNK,
  BatchRescheduleClaimLost,
  BatchRescheduleScopeChanged,
  checkpointBatchRescheduleItem,
  claimBatchReschedule,
  nextBatchRescheduleDue,
  recoverBatchRescheduleItems,
  type BatchRescheduleClaim,
  type BatchRescheduleExecution,
} from './telegram-reschedule-batch-store';

const CHUNK_DEADLINE_MS = 90_000;
@Injectable()
export class TelegramRescheduleBatchWorker
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(TelegramRescheduleBatchWorker.name);
  private stopped = false;
  private readonly due = new TelegramImportDueWorker(
    () => this.processNext(),
    () => nextBatchRescheduleDue(this.prisma),
    () => this.logger.warn('Could not process reschedule batches'),
  );
  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
  ) {}
  onApplicationBootstrap() {
    if (!isLocalTelegramBotRuntime()) this.due.start();
  }
  onApplicationShutdown() {
    this.stopped = true;
    this.due.stop();
  }
  wake() {
    if (!isLocalTelegramBotRuntime()) this.due.wake();
  }

  async processNext() {
    if (this.stopped || isLocalTelegramBotRuntime()) return false;
    const row = await claimBatchReschedule(this.prisma);
    if (!row) return false;
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    let failure: unknown;
    let initialUnprocessed: number | undefined;
    try {
      const pending = await this.prisma.$transaction(async (tx) => {
        await recoverBatchRescheduleItems(tx, row);
        await assertBatchRescheduleClaim(tx, row);
        initialUnprocessed =
          await tx.telegramManagedPostRescheduleBatchItem.count({
            where: { operationId: row.id, status: 'PENDING' },
          });
        return tx.telegramManagedPostRescheduleBatchItem.findMany({
          where: { operationId: row.id, status: 'PENDING' },
          orderBy: { position: 'asc' },
          take: BATCH_RESCHEDULE_CHUNK,
        });
      });
      if (pending.length)
        await Promise.race([
          this.execute(row, pending, controller.signal),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              controller.abort();
              reject(new Error('Reschedule batch chunk deadline reached'));
            }, CHUNK_DEADLINE_MS);
            timer.unref?.();
          }),
        ]);
    } catch (error) {
      failure = error;
    } finally {
      if (timer) clearTimeout(timer);
      controller.abort();
    }
    if (!(failure instanceof BatchRescheduleClaimLost)) {
      try {
        await this.finish(row, failure, initialUnprocessed);
      } catch (error) {
        if (!(error instanceof BatchRescheduleClaimLost)) throw error;
      }
    }
    return true;
  }

  private async execute(
    row: BatchRescheduleClaim,
    items: Item[],
    signal: AbortSignal,
  ) {
    const active = () => {
      if (this.stopped || signal.aborted) throw new BatchRescheduleClaimLost();
    };
    const byPost = new Map(items.map((item) => [item.postId, item]));
    const begun = new Set<string>();
    const execution: BatchRescheduleExecution = {
      expectedSenders: new Map(
        items
          .filter(
            (item) =>
              item.scheduleMode === 'TELEGRAM_NATIVE' &&
              item.sourceId &&
              item.telegramUserId,
          )
          .map((item) => [item.sourceId!, item.telegramUserId!]),
      ),
      beforePost: async (post) => {
        active();
        const item = byPost.get(post.id);
        if (!item) throw new BatchRescheduleClaimLost();
        let reconcileOnly = false;
        const started = await this.prisma.$transaction(async (tx) => {
          await assertBatchRescheduleClaim(tx, row);
          active();
          const nativeCommand =
            await tx.telegramManagedPostNativeRescheduleOperation.findFirst({
              where: {
                workspaceId: row.workspaceId,
                postId: post.id,
                status: { in: ['PENDING', 'RUNNING'] },
              },
              select: { id: true },
            });
          if (nativeCommand || !batchItemOriginal(item, post)) {
            await checkpointBatchRescheduleItem(tx, row, item, 'FAILED');
            return false;
          }
          const previousUnknown =
            await tx.telegramManagedPostRescheduleBatchItem.findFirst({
              where: {
                postId: post.id,
                status: 'UNKNOWN',
                operation: {
                  workspaceId: row.workspaceId,
                  channelId: row.channelId,
                },
              },
              select: { id: true },
            });
          const nativeUnknown =
            await tx.telegramManagedPostNativeRescheduleOperation.findFirst({
              where: {
                workspaceId: row.workspaceId,
                postId: post.id,
                status: 'UNKNOWN',
              },
              select: { id: true },
            });
          if (previousUnknown || nativeUnknown) {
            const receipt =
              await tx.telegramManagedPostNativeRecovery.findFirst({
                where: {
                  postId: post.id,
                  workspaceId: row.workspaceId,
                  channelId: row.channelId,
                  status: 'ACKED',
                },
                select: { owner: true },
              });
            if (
              !receipt ||
              receipt.owner !==
                (previousUnknown
                  ? batchRescheduleOwner(previousUnknown.id)
                  : `reschedule:command:${nativeUnknown?.id}`)
            ) {
              await checkpointBatchRescheduleItem(tx, row, item, 'FAILED');
              return false;
            }
            reconcileOnly = true;
          }
          const live = await tx.telegramManagedPost.findFirst({
            where: {
              id: post.id,
              workspaceId: row.workspaceId,
              telegramChannelId: row.channelId,
              updatedAt: item.expectedRevision,
              status: 'SCHEDULED',
            },
            select: { id: true },
          });
          if (!live) {
            await checkpointBatchRescheduleItem(tx, row, item, 'FAILED');
            return false;
          }
          const changed =
            await tx.telegramManagedPostRescheduleBatchItem.updateMany({
              where: { id: item.id, operationId: row.id, status: 'PENDING' },
              data: { status: 'RUNNING' },
            });
          if (changed.count !== 1) throw new BatchRescheduleClaimLost();
          try {
            await assertBatchRescheduleItem(tx, row, item);
          } catch (error) {
            if (!(error instanceof BatchRescheduleScopeChanged)) throw error;
            await checkpointBatchRescheduleItem(tx, row, item, 'FAILED');
            return false;
          }
          return true;
        });
        if (!started) return undefined;
        begun.add(post.id);
        return {
          owner: batchRescheduleOwner(item.id),
          reconcileOnly,
          signal,
          assertActive: async (tx) => {
            active();
            await assertBatchRescheduleItem(tx, row, item);
            active();
          },
          afterPersist: async (tx, stage) => {
            active();
            await assertBatchRescheduleItem(tx, row, item);
            await checkpointBatchRescheduleItem(tx, row, item, stage);
          },
        };
      },
      afterOutcome: async (postId, stage, uncertain) => {
        active();
        const item = byPost.get(postId);
        if (!item) return;
        await this.prisma.$transaction((tx) =>
          checkpointBatchRescheduleItem(
            tx,
            row,
            item,
            begun.has(postId) ? stage : 'FAILED',
            uncertain,
          ),
        );
      },
    };
    const contextId = ContextIdFactory.create();
    this.moduleRef.registerRequestByContextId(
      {
        headers: { 'x-workspace-id': row.workspaceId },
        user: { sub: row.actorUserId },
      },
      contextId,
    );
    const service = await this.moduleRef.resolve(
      TelegramManagedPostReschedulerService,
      contextId,
      { strict: false },
    );
    active();
    await service.rescheduleChannelScheduledPosts(
      row.actorUserId,
      row.channelId,
      undefined,
      items.map((item) => item.postId),
      execution,
    );
  }

  private async finish(
    row: BatchRescheduleClaim,
    error: unknown,
    initialUnprocessed: number | undefined,
  ) {
    await this.prisma.$transaction(async (tx) => {
      const now = await assertBatchRescheduleClaim(tx, row, false);
      await tx.telegramManagedPostRescheduleBatchItem.updateMany({
        where: { operationId: row.id, status: 'RUNNING' },
        data: {
          status: 'UNKNOWN',
          resultStage: 'FAILED',
          errorCode: 'REMOTE_UNCERTAIN',
        },
      });
      const unprocessed = await tx.telegramManagedPostRescheduleBatchItem.count(
        { where: { operationId: row.id, status: 'PENDING' } },
      );
      const progress =
        initialUnprocessed !== undefined && unprocessed < initialUnprocessed;
      const failures = !progress && unprocessed ? row.failures + 1 : 0;
      if (failures >= 3 || error instanceof BatchRescheduleScopeChanged)
        await tx.telegramManagedPostRescheduleBatchItem.updateMany({
          where: { operationId: row.id, status: 'PENDING' },
          data: {
            status: 'FAILED',
            resultStage: 'FAILED',
            errorCode: 'ORIGINAL_SCHEDULE_UNAVAILABLE',
          },
        });
      const groups = await tx.telegramManagedPostRescheduleBatchItem.groupBy({
        by: ['status'],
        where: { operationId: row.id },
        _count: { _all: true },
      });
      const pending =
        groups.find((group) => group.status === 'PENDING')?._count._all ?? 0;
      const successful =
        groups.find((group) => group.status === 'SUCCESS')?._count._all ?? 0;
      const data: Prisma.TelegramManagedPostRescheduleBatchOperationUpdateManyMutationInput =
        {
          status: pending
            ? 'PENDING'
            : successful === row.total
              ? 'SUCCESS'
              : successful
                ? 'PARTIAL'
                : 'FAILED',
          claimToken: null,
          failures,
          dueAt: pending
            ? new Date(+now + (failures ? 1_000 * 2 ** (failures - 1) : 0))
            : null,
          updatedAt: now,
        };
      const changed =
        await tx.telegramManagedPostRescheduleBatchOperation.updateMany({
          where: { id: row.id, status: 'RUNNING', claimToken: row.claimToken },
          data,
        });
      if (changed.count !== 1) throw new BatchRescheduleClaimLost();
    });
  }
}
