import { AUTOPILOT_LEASE_MS } from './telegram-ai-posting-autopilot-policy';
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
import { autopilotLeases } from './telegram-ai-posting-autopilot-leases';
import {
  AutopilotSharedBatchReports,
  closedSharedBatchRow,
  readSharedBatchProgress,
  SHARED_BATCH_RETRY_HOURS,
  SHARED_BATCH_STAGE,
  sharedBatchStage,
  sharedBatchWindow,
  type SharedBatchRun,
  type SharedBatchWindow,
} from './telegram-ai-posting-autopilot-shared-batch';
import {
  AutopilotReportOutbox,
  REPORT_STAGE,
  waitingReportStage,
} from './telegram-ai-posting-autopilot-report-outbox';

@Injectable()
export class TelegramAiPostingAutopilotService {
  private readonly reports: AutopilotReportOutbox;
  private readonly sharedReports: AutopilotSharedBatchReports;

  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
    private readonly workspace: WorkspaceService,
    private readonly notifications: TelegramAiPostingAutopilotNotificationService,
    @Optional() private readonly deployment?: AiDeploymentConfig,
  ) {
    this.reports = new AutopilotReportOutbox(prisma, notifications);
    this.sharedReports = new AutopilotSharedBatchReports(prisma, notifications);
  }

  async nextDueAt() {
    if (this.deployment?.postingAutopilotEnabled === false) return null;
    const now = new Date();
    const [next, leased, deliveryAt, reportAt] = await Promise.all([
      this.prisma.telegramAiPostingSettings.findFirst({
        where: {
          autopilotEnabled: true,
          mode: { in: ['AUTOPILOT', 'REVIEW'] },
          autopilotNextRunAt: { not: null },
          OR: [{ autopilotLeaseExpiresAt: null }, { autopilotLeaseExpiresAt: { lte: now } }],
        },
        orderBy: { autopilotNextRunAt: 'asc' },
        select: { autopilotNextRunAt: true },
      }),
      this.prisma.telegramAiPostingSettings.findFirst({
        where: {
          autopilotEnabled: true, mode: { in: ['AUTOPILOT', 'REVIEW'] },
          autopilotNextRunAt: { lte: now }, autopilotLeaseExpiresAt: { gt: now },
        },
        orderBy: { autopilotLeaseExpiresAt: 'asc' },
        select: { autopilotLeaseExpiresAt: true },
      }),
      this.moduleRef
        .resolve(AiPostingAutopilotNotificationsService, undefined, {
          strict: false,
        })
        .then((service) => service.nextDueDeliveryAt()),
      this.reports.nextAttemptAt(),
    ]);
    const values = [next?.autopilotNextRunAt, leased?.autopilotLeaseExpiresAt, deliveryAt, reportAt]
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
        autopilotNextRunAt: { lte: now },
        OR: [
          { autopilotLeaseExpiresAt: null },
          { autopilotLeaseExpiresAt: { lte: now } },
        ],
      },
      orderBy: { autopilotNextRunAt: 'asc' },
      take: Math.min(20, Math.max(1, limit)),
      select: {
        id: true,
        workspaceId: true,
        telegramChannelId: true,
        configurationVersion: true,
        autopilotNextRunAt: true,
        autopilotRetryOfRunId: true,
        mode: true,
        configuration: true,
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
    const flushReports = async () => {
      try {
        await this.reports.flush();
      } catch {
        totals.notificationFailures++;
      }
      try {
        await this.sharedReports.flush();
      } catch {
        totals.notificationFailures++;
      }
    };
    // Results left by a batch that died or could not queue its report.
    await flushReports();
    const batchId = randomUUID();
    const processRow = async (row: (typeof due)[number], owner: string) => {
      let claim: { count: number };
      if (autopilotLeases.stopping()) return;
      autopilotLeases.hold(owner, row.id);
      try {
        claim = await this.prisma.telegramAiPostingSettings.updateMany({
          where: {
            id: row.id,
            autopilotEnabled: true,
            mode: { in: ['AUTOPILOT', 'REVIEW'] },
            autopilotNextRunAt: row.autopilotNextRunAt,
            OR: [
              { autopilotLeaseExpiresAt: null },
              { autopilotLeaseExpiresAt: { lte: now } },
            ],
          },
          data: {
            autopilotLeaseOwner: owner,
            autopilotLeaseExpiresAt: new Date(Date.now() + AUTOPILOT_LEASE_MS),
          },
        });
      } catch {
        totals.failed++;
        return;
      }
      if (!claim.count) return;
      if (await autopilotLeases.settleInterrupted(this.prisma, owner)) return;
      // Before its first day the channel works as usual, but never sleeps through that day.
      const window = row.mode === 'AUTOPILOT'
        ? sharedBatchWindow(row.workspaceId, row.configuration, now)
        : null;
      const batch = window && window.start <= now ? window : null;
      let progress: Awaited<ReturnType<typeof readSharedBatchProgress>> | null = null;
      let run: { id: string } | null = null;
      try {
        if (batch) {
          // No ordinary run follows soon, so a held ordinary report must not wait for one.
          await this.reports.release(row.workspaceId, row.telegramChannelId);
          progress = await readSharedBatchProgress(this.prisma, row, batch.key);
          if (batch.end <= now || progress.finished || progress.exhausted) {
            await this.leaveSharedBatch(row.id, owner, batch, progress);
            return;
          }
        }
        totals.processed++;
        run = await this.prisma.telegramAiPostingAutopilotRun.create({
          data: {
            workspaceId: row.workspaceId,
            telegramChannelId: row.telegramChannelId,
            settingsVersion: row.configurationVersion,
            retryOfRunId: row.autopilotRetryOfRunId,
            trigger: batch ? 'SHARED_BATCH' : row.autopilotRetryOfRunId ? 'MANUAL_RETRY' : 'WEEKLY_DUE',
            status: 'RUNNING',
            currentStage: 'START',
            ...(batch ? sharedBatchStage(batch) : waitingReportStage(batchId)),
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
      autopilotLeases.run(owner, run.id);
      if (await autopilotLeases.settleInterrupted(this.prisma, owner)) return;
      try {
        const result = await this.processChannel(
          row.workspaceId,
          row.telegramChannelId,
          run.id,
          owner,
          batch && progress
            ? { end: batch.end, through: batch.through, triedPostIds: progress.triedPostIds }
            : undefined,
        );
        // A refused schedule is tried again with a fresh calendar; the report waits for it.
        const batchDone = !result.schedulingErrorCount || Boolean(progress?.lastRun);
        const nextCheckHours = batch && !batchDone ? SHARED_BATCH_RETRY_HOURS : result.nextCheckHours;
        totals.scheduled += result.scheduled;
        totals.generated += result.generated;
        // A shutdown took the lease: the run still keeps what it saved, and its report waits.
        const interrupted = await autopilotLeases.settleInterrupted(this.prisma, owner);
        if (interrupted || result.status === 'STOPPED') {
          await this.prisma.telegramAiPostingSettings.updateMany({
            where: { id: row.id, autopilotLeaseOwner: owner },
            data: { autopilotLeaseOwner: null, autopilotLeaseExpiresAt: null },
          });
          // One transaction: the report never sees a held stage without the stored summary.
          await this.prisma.$transaction(async (tx) => {
            await tx.telegramAiPostingAutopilotRun.update({
              where: { id: run.id },
              data: {
                status: 'STOPPED',
                currentStage: 'STOPPED',
                completedAt: new Date(),
                summary: result,
              },
            });
            await tx.telegramAiPostingAutopilotStage.updateMany({
              where: { runId: run.id, stage: REPORT_STAGE },
              data: { status: 'DEFERRED' },
            });
          });
          return;
        }
        const releaseWhere = {
          id: row.id,
          autopilotLeaseOwner: owner,
          autopilotEnabled: true,
          autopilotLeaseExpiresAt: { gt: new Date() },
        };
        const outcome = {
          autopilotLeaseOwner: null,
          autopilotLeaseExpiresAt: null,
          autopilotLastRunAt: new Date(),
          autopilotLastStatus: result.status,
          autopilotLastError: result.errors.join('; ').slice(0, 1000) || null,
          autopilotLastSummary: result,
        };
        // One transaction: the lease is never released without the stored result.
        const released = await this.prisma.$transaction(async (tx) => {
          let release = await tx.telegramAiPostingSettings.updateMany({
            where: { ...releaseWhere, autopilotNextRunAt: row.autopilotNextRunAt },
            data: {
              ...outcome,
              // A retry within the hour counts from the end: the run itself may outlast it.
              autopilotNextRunAt: batch && batchDone ? batch.nextStart : new Date(Math.min(
                (nextCheckHours < 1 ? Date.now() : now.getTime()) + nextCheckHours * 60 * 60_000,
                window && !batch ? +window.start : Infinity,
              )),
              autopilotRetryOfRunId: null,
            },
          });
          // The owner requested an earlier run while this one was working: keep that request.
          if (!release.count)
            release = await tx.telegramAiPostingSettings.updateMany({
              where: releaseWhere,
              data: outcome,
            });
          if (!release.count) return release;
          await tx.telegramAiPostingAutopilotRun.update({
            where: { id: run!.id },
            data: {
              status: result.status,
              currentStage: 'COMPLETE',
              completedAt: new Date(),
              summary: result,
            },
          });
          await tx.telegramAiPostingAutopilotStage.updateMany({
            where: { runId: run!.id, stage: batch ? SHARED_BATCH_STAGE : REPORT_STAGE },
            data: { status: batch && !batchDone ? 'RETRY' : 'PENDING', startedAt: new Date() },
          });
          return release;
        });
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
            await this.holdStoppedReport(run.id);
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
      } catch (error) {
        if (await autopilotLeases.settleInterrupted(this.prisma, owner)) return;
        totals.failed++;
        const errorType = classifyAutopilotError(error);
        await Promise.allSettled([
          ...(batch ? [] : [this.skipReport(run.id)]),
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
          // One transaction: a sleeping channel always leaves its batch row finished.
          this.prisma.$transaction(async (tx) => {
            if (batch)
              await tx.telegramAiPostingAutopilotStage.updateMany({
                where: { runId: run.id, stage: SHARED_BATCH_STAGE },
                data: { status: progress?.lastRun ? 'PENDING' : 'RETRY', startedAt: new Date() },
              });
            await tx.telegramAiPostingSettings.updateMany({
              where: {
                id: row.id,
                autopilotLeaseOwner: owner,
                autopilotEnabled: true,
              },
              data: {
                autopilotNextRunAt: batch && progress?.lastRun
                  ? batch.nextStart
                  : new Date(Date.now() + (batch ? SHARED_BATCH_RETRY_HOURS : 1) * 60 * 60_000),
                autopilotLeaseOwner: null,
                autopilotLeaseExpiresAt: null,
                autopilotLastRunAt: new Date(),
                autopilotLastStatus: 'FAILED',
                autopilotLastError: errorType,
                autopilotRetryOfRunId: null,
              },
            });
          }),
        ]);
        // The batch report names a failed channel itself.
        if (batch) return;
        try {
          await this.reports.release(row.workspaceId, row.telegramChannelId);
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
    // Every due channel starts at once (at most 20), so none queues behind slow ones.
    const timer = setInterval(() => void flushReports(), 60_000);
    timer.unref?.();
    try {
      await Promise.all(
        due.map(async (row) => {
          const owner = randomUUID();
          try {
            await processRow(row, owner);
          } finally {
            autopilotLeases.drop(owner);
          }
          await flushReports();
        }),
      );
    } finally {
      clearInterval(timer);
    }
    return totals;
  }

  /**
   * A stopped run keeps its saved drafts and costs: its report waits (DEFERRED)
   * until the next run of the set attaches it to one report.
   */
  private holdStoppedReport(runId: string) {
    return this.prisma.telegramAiPostingAutopilotStage.updateMany({
      where: { runId, stage: REPORT_STAGE },
      data: { status: 'DEFERRED' },
    });
  }

  /** The key is planned, out of runs or past its horizon: the channel only waits for the next batch. */
  private leaveSharedBatch(
    settingsId: string,
    owner: string,
    batch: SharedBatchWindow,
    { openStageId, finished }: { openStageId: string | null; finished: boolean },
  ) {
    return this.prisma.$transaction(async (tx) => {
      const left = await tx.telegramAiPostingSettings.updateMany({
        where: { id: settingsId, autopilotLeaseOwner: owner },
        data: {
          autopilotLeaseOwner: null,
          autopilotLeaseExpiresAt: null,
          autopilotNextRunAt: batch.nextStart,
          autopilotRetryOfRunId: null,
        },
      });
      if (left.count && !finished && openStageId)
        await tx.telegramAiPostingAutopilotStage.updateMany({
          where: { id: openStageId, status: { in: ['WAITING', 'RETRY'] } },
          data: closedSharedBatchRow(batch),
        });
    });
  }

  private skipReport(runId: string) {
    return this.prisma.telegramAiPostingAutopilotStage.updateMany({
      where: { runId, stage: REPORT_STAGE },
      data: { status: 'SKIPPED' },
    });
  }

  private async processChannel(workspaceId: string, channelId: string, runId: string, leaseOwner: string, sharedBatch?: SharedBatchRun) {
    const contextId = ContextIdFactory.create();
    this.moduleRef.registerRequestByContextId({ headers: { 'x-workspace-id': workspaceId } }, contextId);
    const channel = await this.moduleRef.resolve(TelegramAiPostingAutopilotChannelService, contextId, { strict: false });
    return channel.run(workspaceId, channelId, runId, leaseOwner, ...(sharedBatch ? [sharedBatch] as const : []));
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
    if (!['FAILED', 'PARTIAL', 'CRITICAL_COVERAGE'].includes(run.status))
      throw new ConflictException('AI_POSTING_AUTOPILOT_RUN_NOT_RETRYABLE');
    const result = await this.prisma.telegramAiPostingSettings.updateMany({
      where: {
        workspaceId,
        telegramChannelId: channelId,
        autopilotEnabled: true,
      },
      data: { autopilotNextRunAt: new Date(), autopilotRetryOfRunId: run.id },
    });
    if (!result.count)
      throw new ConflictException('AI_POSTING_AUTOPILOT_DISABLED');
    notifyScheduledTaskDueWorkChanged('telegram.ai_posting.autopilot');
    return { queued: true, retryOfRunId: run.id };
  }

}
