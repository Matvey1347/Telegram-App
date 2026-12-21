import { Prisma, type TelegramAiPostingSettings } from '@prisma/client';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import { AUTOPILOT_BATCH_RUN_PREFIX } from '../../operations/ai/ai-autopilot-batch-budget';
import { AUTOPILOT_LEASE_MS, hasCappedAutopilotBatch, readAutopilotBatchRun } from './telegram-ai-posting-autopilot-policy';
import {
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { ContextIdFactory, ModuleRef } from '@nestjs/core';
import { AiPostingAutopilotNotificationsService } from '../../operations/notifications/ai-posting-autopilot-notifications.service';
import { TelegramAiPostingAutopilotNotificationService } from './telegram-ai-posting-autopilot-notification.service';
import { classifyAutopilotError } from './telegram-ai-posting-autopilot-error';
import { WorkspaceService } from '../../../common/workspace.service';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { AiDeploymentConfig } from '../../operations/ai/ai-deployment-config.service';
import { TelegramAiPostingAutopilotChannelService } from './telegram-ai-posting-autopilot-channel.service';



type CappedBatchChannel = Pick<TelegramAiPostingSettings,
  'id' | 'workspaceId' | 'telegramChannelId' | 'autopilotLastSummary'>;
type AutopilotResult = Awaited<ReturnType<TelegramAiPostingAutopilotChannelService['run']>>;

@Injectable()
export class TelegramAiPostingAutopilotService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
    private readonly workspace: WorkspaceService,
    private readonly notifications: TelegramAiPostingAutopilotNotificationService,
    @Optional() private readonly deployment?: AiDeploymentConfig,
  ) {}

  async nextDueAt() {
    if (this.deployment?.postingAutopilotEnabled === false) return null;
    const now = new Date();
    const nextInLane = async (
      field: 'autopilotNextRunAt' | 'autopilotCappedNextRunAt',
      expiry: 'autopilotLeaseExpiresAt' | 'autopilotCappedLeaseExpiresAt',
    ) => {
      const active = { autopilotEnabled: true, mode: { in: ['AUTOPILOT', 'REVIEW'] } };
      const [next, leased] = await Promise.all([
        this.prisma.telegramAiPostingSettings.findFirst({
          where: {
            ...active, [field]: { not: null },
            OR: [{ [expiry]: null }, { [expiry]: { lte: now } }],
          },
          orderBy: { [field]: 'asc' }, select: { [field]: true },
        }),
        this.prisma.telegramAiPostingSettings.findFirst({
          where: { ...active, [field]: { lte: now }, [expiry]: { gt: now } },
          orderBy: { [expiry]: 'asc' }, select: { [expiry]: true },
        }),
      ]);
      return [next?.[field], leased?.[expiry]];
    };
    const [normal, capped, deliveryAt] = await Promise.all([
      nextInLane('autopilotNextRunAt', 'autopilotLeaseExpiresAt'),
      nextInLane('autopilotCappedNextRunAt', 'autopilotCappedLeaseExpiresAt'),
      this.moduleRef
        .resolve(AiPostingAutopilotNotificationsService, undefined, { strict: false })
        .then((service) => service.nextDueDeliveryAt()),
    ]);
    const values = [...normal, ...capped, deliveryAt]
      .filter((value): value is Date => value instanceof Date)
      .sort((left, right) => left.getTime() - right.getTime());
    return values[0] ?? null;
  }

  async processDueBatch(limit = 20) {
    if (this.deployment?.postingAutopilotEnabled === false) return {
      processed: 0, scheduled: 0, generated: 0, failed: 0,
      notificationRetries: 0, notificationFailures: 0,
    };
    const now = new Date();
    const due = await this.prisma.telegramAiPostingSettings.findMany({
      where: {
        autopilotEnabled: true,
        mode: { in: ['AUTOPILOT', 'REVIEW'] },
        OR: [
          { autopilotNextRunAt: { lte: now }, OR: [{ autopilotLeaseExpiresAt: null }, { autopilotLeaseExpiresAt: { lte: now } }] },
          { autopilotCappedNextRunAt: { lte: now }, OR: [{ autopilotCappedLeaseExpiresAt: null }, { autopilotCappedLeaseExpiresAt: { lte: now } }] },
        ],
      },
      orderBy: [{ autopilotCappedNextRunAt: { sort: 'asc', nulls: 'last' } }, { autopilotNextRunAt: 'asc' }],
      take: Math.min(20, Math.max(1, limit)),
      select: {
        id: true,
        workspaceId: true,
        telegramChannelId: true,
        configurationVersion: true,
        autopilotNextRunAt: true,
        autopilotCappedNextRunAt: true,
        autopilotRetryOfRunId: true,
        autopilotLastSummary: true,
        updatedAt: true,
      },
    });
    const totals = {
      processed: 0,
      scheduled: 0,
      generated: 0,
      failed: 0,
      notificationRetries: 0,
      notificationFailures: 0,
    };
    try {
      const notifications = await this.moduleRef.resolve(
        AiPostingAutopilotNotificationsService,
        undefined,
        { strict: false },
      );
      const retryResult = await notifications.retryDueDeliveries(50);
      totals.notificationRetries = retryResult.delivered;
      totals.notificationFailures = retryResult.failed;
    } catch {
      totals.notificationFailures++;
    }
    if (due.length) {
      const retentionCutoff = new Date(now.getTime() - 90 * 24 * 60 * 60_000);
      try {
        await this.prisma.telegramAiPostingAutopilotRun.deleteMany({
          where: { createdAt: { lt: retentionCutoff } },
        });
      } catch {
        // Retention cleanup must not block active channel runs.
      }
    }
    const reports = new Map<string, { channelId: string; runId: string; result: Parameters<TelegramAiPostingAutopilotNotificationService['emitRunSummary']>[3] }[]>();
    const isCapped = (row: typeof due[number]) => !!row.autopilotCappedNextRunAt || hasCappedAutopilotBatch(row.autopilotLastSummary);
    const processRow = async (row: typeof due[number]) => {
      const expiry = isCapped(row) ? 'autopilotCappedLeaseExpiresAt' : 'autopilotLeaseExpiresAt';
      const owner = randomUUID();
      let claim: { count: number };
      try {
        claim = await this.prisma.telegramAiPostingSettings.updateMany({
          where: {
            id: row.id,
            autopilotEnabled: true,
            mode: { in: ['AUTOPILOT', 'REVIEW'] },
            autopilotNextRunAt: row.autopilotNextRunAt,
            autopilotCappedNextRunAt: row.autopilotCappedNextRunAt,
            updatedAt: row.updatedAt,
            OR: [
              { [expiry]: null },
              { [expiry]: { lte: now } },
            ],
          },
          data: {
            autopilotLeaseOwner: owner,
            [expiry]: new Date(Date.now() + AUTOPILOT_LEASE_MS),
          },
        });
      } catch {
        totals.failed++;
        return;
      }
      if (!claim.count) return;
      totals.processed++;
      if (isCapped(row)) {
        const batch = readAutopilotBatchRun(row.autopilotLastSummary);
        try {
          const result = await this.processCappedBatch(row, owner, batch);
          if (!result || !batch) return;
          totals.scheduled += result.scheduled;
          totals.generated += result.generated;
          if (!batch.consolidateReport && result.status !== 'STOPPED' &&
              (result.generated || result.errors.length))
            reports.set(row.workspaceId, [
              ...(reports.get(row.workspaceId) ?? []),
              { channelId: row.telegramChannelId, runId: batch.id, result },
            ]);
        } catch {
          totals.failed++;
        }
        return;
      }
      let run: { id: string };
      try {
        run = await this.prisma.telegramAiPostingAutopilotRun.create({
          data: {
            workspaceId: row.workspaceId,
            telegramChannelId: row.telegramChannelId,
            settingsVersion: row.configurationVersion,
            retryOfRunId: row.autopilotRetryOfRunId,
            trigger: row.autopilotRetryOfRunId ? 'MANUAL_RETRY' : 'WEEKLY_DUE',
            status: 'RUNNING',
            currentStage: 'START',
          },
        });
      } catch {
        totals.failed++;
        await this.prisma.telegramAiPostingSettings
          .updateMany({
            where: {
              id: row.id,
              autopilotLeaseOwner: owner,
              autopilotEnabled: true,
              mode: { in: ['AUTOPILOT', 'REVIEW'] },
            },
            data: {
              autopilotNextRunAt: new Date(Date.now() + 60 * 60_000),
              autopilotLeaseOwner: null,
              autopilotLeaseExpiresAt: null,
              autopilotLastStatus: 'FAILED',
              autopilotLastError: 'RUN_HISTORY_WRITE_FAILED',
            },
          })
          .catch(() => undefined);
        return;
      }
      try {
        const result = await this.processChannel(
          row.workspaceId,
          row.telegramChannelId,
          run.id,
          owner,
        );
        totals.scheduled += result.scheduled;
        totals.generated += result.generated;
        if (result.status === 'STOPPED') {
          await this.prisma.telegramAiPostingSettings.updateMany({
            where: { id: row.id, autopilotLeaseOwner: owner },
            data: { autopilotLeaseOwner: null, autopilotLeaseExpiresAt: null },
          });
          await this.prisma.telegramAiPostingAutopilotRun.update({
            where: { id: run.id },
            data: {
              status: 'STOPPED',
              currentStage: 'STOPPED',
              completedAt: new Date(),
              summary: result,
            },
          });
          return;
        }
        const released = await this.prisma.telegramAiPostingSettings.updateMany(
          {
            where: {
              id: row.id,
              autopilotLeaseOwner: owner,
              autopilotEnabled: true,
              autopilotLeaseExpiresAt: { gt: new Date() },
            },
            data: {
              autopilotNextRunAt: new Date(Date.now() + result.nextCheckHours * 60 * 60_000),
              autopilotLeaseOwner: null,
              autopilotLeaseExpiresAt: null,
              autopilotLastRunAt: new Date(),
              autopilotLastStatus: result.status,
              autopilotLastError:
                result.errors.join('; ').slice(0, 1000) || null,
              autopilotLastSummary: result,
              autopilotRetryOfRunId: null,
            },
          },
        );
        if (!released.count) {
          const current = await this.prisma.telegramAiPostingSettings.findFirst(
            {
              where: {
                workspaceId: row.workspaceId,
                telegramChannelId: row.telegramChannelId,
              },
              select: { autopilotEnabled: true },
            },
          );
          if (current?.autopilotEnabled === false) {
            await this.prisma.telegramAiPostingSettings.updateMany({
              where: { id: row.id, autopilotLeaseOwner: owner },
              data: { autopilotLeaseOwner: null, autopilotLeaseExpiresAt: null },
            });
            await this.prisma.telegramAiPostingAutopilotRun.update({
              where: { id: run.id },
              data: {
                status: 'STOPPED',
                currentStage: 'STOPPED',
                completedAt: new Date(),
                summary: result,
              },
            });
            return;
          }
          throw new ConflictException('AI_POSTING_AUTOPILOT_LEASE_LOST');
        }
        await this.prisma.telegramAiPostingAutopilotRun.update({
          where: { id: run.id },
          data: {
            status: result.status,
            currentStage: 'COMPLETE',
            completedAt: new Date(),
            summary: result,
          },
        });
        if (result.generated || result.errors.length)
          reports.set(row.workspaceId, [
            ...(reports.get(row.workspaceId) ?? []),
            { channelId: row.telegramChannelId, runId: run.id, result },
          ]);
      } catch (error) {
        totals.failed++;
        const errorType = classifyAutopilotError(error);
        await Promise.allSettled([
          this.prisma.telegramAiPostingAutopilotRun.update({
            where: { id: run.id },
            data: {
              status: 'FAILED',
              currentStage: 'FAILED',
              completedAt: new Date(),
              failureType: errorType,
              failureMessage: errorType,
            },
          }),
          this.prisma.telegramAiPostingAutopilotStage.create({
            data: {
              runId: run.id,
              stage: 'RUN',
              status: 'FAILED',
              attempt: 1,
              completedAt: new Date(),
              errorType,
              errorMessage: errorType,
            },
          }),
          this.prisma.telegramAiPostingSettings.updateMany({
            where: {
              id: row.id,
              autopilotLeaseOwner: owner,
              autopilotEnabled: true,
            },
            data: {
              autopilotNextRunAt: new Date(Date.now() + 60 * 60_000),
              autopilotLeaseOwner: null,
              autopilotLeaseExpiresAt: null,
              autopilotLastRunAt: new Date(),
              autopilotLastStatus: 'FAILED',
              autopilotLastError: errorType,
              autopilotRetryOfRunId: null,
            },
          }),
        ]);
        try {
          await this.notifications.emitRunFailure(
            row.workspaceId,
            row.telegramChannelId,
            run.id,
            errorType,
          );
        } catch {
          // Notification failure is separately recorded by its adapter when possible.
        }
      }
    };
    const manual = due.filter(isCapped);
    for (let index = 0; index < manual.length; index += 3)
      await Promise.all(manual.slice(index, index + 3).map(processRow));
    for (const row of due)
      if (!isCapped(row)) await processRow(row);
    for (const [workspaceId, items] of reports)
      await this.notifications.emitCombinedRunSummary(workspaceId, items);
    return totals;
  }

  private async processCappedBatch(
    row: CappedBatchChannel,
    owner: string,
    batch: ReturnType<typeof readAutopilotBatchRun>,
  ) {
    const runWhere = batch ? {
      id: batch.id, workspaceId: row.workspaceId, telegramChannelId: row.telegramChannelId,
      trigger: 'MANUAL_BATCH',
    } : null;
    const started = runWhere && this.deployment?.postingCappedBatchEnabled
      ? await this.prisma.telegramAiPostingAutopilotRun.updateMany({
          where: { ...runWhere, status: 'QUEUED' },
          data: { status: 'RUNNING', currentStage: 'START', generationLeaseOwner: owner },
        })
      : null;
    let result: AutopilotResult | undefined;
    let failure = 'AI_POSTING_BATCH_INTERRUPTED';
    if (started?.count && batch) {
      try {
        result = await this.processChannel(row.workspaceId, row.telegramChannelId, batch.id, owner);
      } catch (error) {
        failure = classifyAutopilotError(error);
      }
    }

    return this.prisma.$transaction(async (tx) => {
      // Fence any late admission before checking for operations already dispatched.
      await acquirePostgresTransactionLock(tx, `internal-ai:${row.workspaceId}`);
      const now = new Date();
      const lease = { id: row.id, autopilotLeaseOwner: owner, autopilotCappedLeaseExpiresAt: { gt: now } };
      const settings = await tx.telegramAiPostingSettings.findFirst({
        where: lease, select: { autopilotEnabled: true },
      });
      if (!settings) return;
      if (runWhere) {
        await tx.telegramAiPostingAutopilotRun.updateMany({
          where: { ...runWhere, status: { in: ['QUEUED', 'RUNNING'] } },
          data: result ? {
            status: result.status, currentStage: 'COMPLETE', completedAt: now,
            summary: { ...result, count: batch?.count, batchId: batch?.batchId,
              consolidateReport: batch?.consolidateReport,
              ...(batch?.budgetPolicy === undefined ? {} : { budgetPolicy: batch.budgetPolicy }),
              ...(batch?.spendLimitCents === undefined ? {} : { spendLimitCents: batch.spendLimitCents }),
            } as Prisma.InputJsonObject,
          } : { status: 'FAILED', currentStage: 'FAILED', completedAt: now, failureType: failure },
        });
      }
      const inFlight = batch && await tx.aiOperation.findFirst({
        where: {
          workspaceId: row.workspaceId, aiPostingAutopilotRunId: batch.id,
          status: 'RUNNING', deadlineAt: { gt: now },
        },
        orderBy: { deadlineAt: 'desc' },
        select: { deadlineAt: true },
      });
      const { cappedBatchRequest: _capped, batchRequest: _legacy, ...previous } =
        (row.autopilotLastSummary ?? {}) as Prisma.InputJsonObject;
      const next = new Date(Math.max(
        batch?.resumeAt?.getTime() ?? 0,
        +now + (result?.nextCheckHours ?? 6) * 60 * 60_000,
      ));
      const released = await tx.telegramAiPostingSettings.updateMany({
        where: lease,
        data: {
          autopilotNextRunAt: !inFlight && settings.autopilotEnabled ? next : null,
          autopilotCappedNextRunAt: inFlight?.deadlineAt ?? null,
          autopilotLeaseOwner: null,
          autopilotCappedLeaseExpiresAt: null,
          ...(inFlight ? {} : {
            autopilotLastStatus: result?.status ?? 'FAILED',
            autopilotLastRunAt: now,
            autopilotLastError: result ? result.errors.join('; ').slice(0, 1000) || null : failure,
            autopilotLastSummary: result ?? previous,
          }),
        },
      });
      return released.count && !inFlight ? result : undefined;
    });
  }

  private async processChannel(workspaceId: string, channelId: string, runId: string, leaseOwner: string) {
    const contextId = ContextIdFactory.create();
    this.moduleRef.registerRequestByContextId({ headers: { 'x-workspace-id': workspaceId } }, contextId);
    const channel = await this.moduleRef.resolve(TelegramAiPostingAutopilotChannelService, contextId, { strict: false });
    return channel.run(workspaceId, channelId, runId, leaseOwner);
  }

  async listRuns(userId: string, channelId: string) {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(userId);
    const channel = await this.prisma.telegramChannel.findFirst({
      where: { id: channelId, workspaceId },
      select: { id: true },
    });
    if (!channel) return [];
    return this.prisma.telegramAiPostingAutopilotRun.findMany({
      where: { workspaceId, telegramChannelId: channelId },
      orderBy: { createdAt: 'desc' },
      take: 30,
      include: { stages: { orderBy: { createdAt: 'asc' }, take: 50 } },
    });
  }

  async retryRun(userId: string, channelId: string, runId: string) {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(userId);
    const run = await this.prisma.telegramAiPostingAutopilotRun.findFirst({
      where: { id: runId, workspaceId, telegramChannelId: channelId },
      select: { id: true, status: true },
    });
    if (!run) throw new NotFoundException('Content Autopilot run not found');
    if (run.id.startsWith(AUTOPILOT_BATCH_RUN_PREFIX) ||
        !['FAILED', 'PARTIAL', 'CRITICAL_COVERAGE'].includes(run.status))
      throw new ConflictException('AI_POSTING_AUTOPILOT_RUN_NOT_RETRYABLE');
    const result = await this.prisma.telegramAiPostingSettings.updateMany({
      where: {
        workspaceId,
        telegramChannelId: channelId,
        autopilotEnabled: true,
        autopilotCappedNextRunAt: null,
      },
      data: { autopilotNextRunAt: new Date(), autopilotRetryOfRunId: run.id },
    });
    if (!result.count)
      throw new ConflictException('AI_POSTING_AUTOPILOT_DISABLED');
    notifyScheduledTaskDueWorkChanged('telegram.ai_posting.autopilot');
    return { queued: true, retryOfRunId: run.id };
  }

}
