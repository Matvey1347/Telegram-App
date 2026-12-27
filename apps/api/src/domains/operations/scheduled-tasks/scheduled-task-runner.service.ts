import {
  ConflictException,
  forwardRef,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  ScheduledTaskRunSummary,
  ScheduledTaskSchedule,
} from '@telegram-system/shared';
import { randomUUID } from 'crypto';
import { sanitizeOperationalError } from '../../../common/security/operational-error';
import { PrismaService } from '../../../prisma/prisma.service';
import { computeNextRunAt } from './schedule-utils';
import { ScheduledTaskLockService } from './scheduled-task-lock.service';
import { ScheduledTaskNotificationsService } from './scheduled-task-notifications.service';
import type { ScheduledTaskDefinition } from './scheduled-task.types';

const CLAIM_TTL_MS = 10 * 60_000;
const RENEWAL_INTERVAL_MS = 60_000;

@Injectable()
export class ScheduledTaskRunnerService {
  private readonly logger = new Logger(ScheduledTaskRunnerService.name);
  private readonly ownerId = randomUUID();

  constructor(
    private readonly prisma: PrismaService,
    private readonly locks: ScheduledTaskLockService,
    @Inject(forwardRef(() => ScheduledTaskNotificationsService))
    private readonly notifications: ScheduledTaskNotificationsService,
  ) {}

  async executeScheduledOccurrence(
    definition: ScheduledTaskDefinition,
    config: ScheduledConfig,
  ) {
    const scheduledFor = config.nextScheduledRunAt!;
    const acquired = await this.acquireLock(definition, config);
    if (!acquired) return null;
    try {
      const run = await this.claimAttempt(definition, config, scheduledFor);
      if (!run) return null;
      if (run.status !== 'RUNNING') {
        await this.advanceOccurrence(definition, config, scheduledFor);
        return toRunSummary(run);
      }
      return await this.executeClaimed(definition, config, run, scheduledFor);
    } catch (error) {
      // The claim must not outlive a failed run (closed pool, lost write):
      // other owners would otherwise wait out the whole claim TTL.
      await this.releaseClaim(config.id);
      throw error;
    } finally {
      await this.locks.release(config.lockKey, this.ownerId).catch(() => {});
    }
  }

  /**
   * Claims the occurrence and its run attempt in one commit, so an executor
   * never holds, or picks up later, an attempt that belongs to another claim.
   * Lock order is config, then run, the same as on completion.
   */
  private claimAttempt(
    definition: ScheduledTaskDefinition,
    config: ScheduledConfig,
    scheduledFor: Date,
  ) {
    const claimTime = new Date();
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.scheduledTaskConfig.updateMany({
        where: {
          id: config.id,
          updatedAt: config.updatedAt,
          enabled: true,
          nextScheduledRunAt: scheduledFor,
          OR: [
            { scheduledClaimExpiresAt: null },
            { scheduledClaimExpiresAt: { lt: claimTime } },
          ],
        },
        data: {
          scheduledClaimOwner: this.ownerId,
          scheduledClaimExpiresAt: new Date(claimTime.getTime() + CLAIM_TTL_MS),
        },
      });
      if (claimed.count !== 1) return null;
      const existing = await tx.scheduledTaskRun.findUnique({
        where: {
          scheduledTaskConfigId_scheduledFor: {
            scheduledTaskConfigId: config.id,
            scheduledFor,
          },
        },
      });
      if (!existing) {
        return tx.scheduledTaskRun.create({
          data: {
            taskKey: definition.key,
            workspaceId: config.workspaceId,
            scheduledTaskConfigId: config.id,
            scheduledFor,
            trigger: 'SCHEDULE',
            status: 'RUNNING',
          },
        });
      }
      if (existing.status !== 'RUNNING') return existing;
      // Fails if the previous attempt has just finished: the claim rolls back.
      return tx.scheduledTaskRun.update({
        where: { id: existing.id, status: 'RUNNING' },
        data: { startedAt: new Date(), finishedAt: null, error: null },
      });
    });
  }

  private async releaseClaim(configId: string) {
    try {
      await this.prisma.scheduledTaskConfig.updateMany({
        where: { id: configId, scheduledClaimOwner: this.ownerId },
        data: { scheduledClaimOwner: null, scheduledClaimExpiresAt: null },
      });
    } catch (error) {
      this.logger.warn(
        `Scheduled task claim release failed: ${sanitizeOperationalError(error)}`,
      );
    }
  }

  async executeManual(
    definition: ScheduledTaskDefinition,
    config: ScheduledConfig,
  ) {
    const acquired = await this.acquireLock(definition, config);
    if (!acquired)
      throw new ConflictException('Scheduled task is already running');
    try {
      const run = await this.prisma.scheduledTaskRun.create({
        data: {
          taskKey: definition.key,
          workspaceId: config.workspaceId,
          trigger: 'MANUAL',
          status: 'RUNNING',
        },
      });
      const summary = await this.executeClaimed(definition, config, run, null);
      if (!summary) {
        throw new ConflictException('Scheduled task run was taken over');
      }
      return summary;
    } finally {
      await this.locks.release(config.lockKey, this.ownerId);
    }
  }

  private acquireLock(
    definition: ScheduledTaskDefinition,
    config: ScheduledConfig,
  ) {
    return this.locks.acquire({
      lockKey: config.lockKey,
      taskKey: definition.key,
      workspaceId: config.workspaceId,
      ownerId: this.ownerId,
    });
  }

  private async executeClaimed(
    definition: ScheduledTaskDefinition,
    config: ScheduledConfig,
    run: RunShape,
    scheduledFor: Date | null,
  ) {
    const startedAt = Date.now();
    const renewal = setInterval(() => {
      void this.renewClaim(config, scheduledFor).catch((error) =>
        this.logger.warn(
          `Scheduled task claim renewal failed: ${sanitizeOperationalError(error)}`,
        ),
      );
    }, RENEWAL_INTERVAL_MS);
    renewal.unref?.();
    let persisted: RunShape | null;
    let executionDetails: unknown;
    let continueAfterMs: number | undefined;
    let continuationClaimed = false;
    try {
      const result = await definition.execute({
        taskKey: definition.key,
        workspaceId: config.workspaceId,
        trigger: scheduledFor ? 'SCHEDULE' : 'MANUAL',
      });
      executionDetails = result?.details;
      continueAfterMs = result?.continueAfterMs;
      const status = result?.failureReason ? 'FAILED' : result?.skipped ? 'SKIPPED' : 'SUCCESS';
      const finished = {
        where: attemptOf(run),
        data: {
          status,
          finishedAt: new Date(),
          durationMs: Date.now() - startedAt,
          resultSummary: result?.summary ?? null,
          error: result?.failureReason ? sanitizeOperationalError(result.failureReason) : null,
        },
      } as const;
      if (
        scheduledFor &&
        continueAfterMs !== undefined &&
        !definition.dueDriven
      ) {
        // One transaction: a restart cannot record the run as done yet lose
        // the pause that continues its unfinished work.
        const [claim, updated] = await this.prisma.$transaction([
          this.prisma.scheduledTaskConfig.updateMany(
            this.advanceArgs(config, scheduledFor, continueAfterMs),
          ),
          this.prisma.scheduledTaskRun.update(finished),
        ]);
        persisted = updated;
        continuationClaimed = claim.count === 1;
        if (!continuationClaimed) {
          this.logger.warn(
            'Scheduled occurrence claim was lost before completion',
          );
        }
      } else {
        persisted = await this.prisma.scheduledTaskRun.update(finished);
      }
    } catch (error) {
      // A refused success write lands here too and is refused again.
      persisted = await this.failAttempt(run, startedAt, error);
    } finally {
      clearInterval(renewal);
    }
    if (!persisted) {
      // Another executor owns the run now: its outcome, schedule and
      // notification are the only ones that count.
      this.logger.warn(`Stale attempt of run ${run.id} was discarded`);
      return null;
    }
    let advancementError: unknown;
    if (scheduledFor && !continuationClaimed) {
      try {
        await this.advanceOccurrence(definition, config, scheduledFor);
      } catch (error) {
        advancementError = error;
      }
    }
    await this.notifySafely(definition, config, persisted, executionDetails);
    if (advancementError) throw advancementError;
    return toRunSummary(persisted);
  }

  private async failAttempt(run: RunShape, startedAt: number, error: unknown) {
    try {
      return await this.prisma.scheduledTaskRun.update({
        where: attemptOf(run),
        data: {
          status: 'FAILED',
          finishedAt: new Date(),
          durationMs: Date.now() - startedAt,
          error: sanitizeOperationalError(error),
        },
      });
    } catch (writeError) {
      // P2025 from this write means the attempt token has moved.
      if (
        writeError instanceof Prisma.PrismaClientKnownRequestError &&
        writeError.code === 'P2025'
      ) {
        return null;
      }
      throw writeError;
    }
  }

  private async renewClaim(config: ScheduledConfig, scheduledFor: Date | null) {
    const lease = await this.locks.renew(config.lockKey, this.ownerId);
    if (lease.count !== 1) {
      throw new Error('Scheduled task execution lease was lost');
    }
    if (!scheduledFor) return;
    const claim = await this.prisma.scheduledTaskConfig.updateMany({
      where: {
        id: config.id,
        nextScheduledRunAt: scheduledFor,
        scheduledClaimOwner: this.ownerId,
      },
      data: {
        scheduledClaimExpiresAt: new Date(Date.now() + CLAIM_TTL_MS),
      },
    });
    if (claim.count !== 1) {
      throw new Error('Scheduled occurrence claim was lost');
    }
  }

  private advanceArgs(
    config: ScheduledConfig,
    scheduledFor: Date,
    continueAfterMs?: number,
    dueDriven = false,
  ) {
    return {
      where: {
        id: config.id,
        nextScheduledRunAt: scheduledFor,
        scheduledClaimOwner: this.ownerId,
      },
      data: {
        nextScheduledRunAt: dueDriven
          ? null
          : continueAfterMs !== undefined
            ? new Date(Date.now() + continueAfterMs)
            : computeNextRunAt(
                config.schedule as ScheduledTaskSchedule,
                new Date(),
              ),
        scheduledClaimOwner: null,
        scheduledClaimExpiresAt: null,
      },
    };
  }

  private async advanceOccurrence(
    definition: ScheduledTaskDefinition,
    config: ScheduledConfig,
    scheduledFor: Date,
  ) {
    const advanced = await this.prisma.scheduledTaskConfig.updateMany(
      this.advanceArgs(config, scheduledFor, undefined, definition.dueDriven),
    );
    if (advanced.count !== 1) {
      throw new Error('Scheduled occurrence claim was lost before completion');
    }
  }

  private async notifySafely(
    definition: ScheduledTaskDefinition,
    config: ScheduledConfig,
    run: RunShape,
    details: unknown,
  ) {
    const enabled =
      run.status === 'SUCCESS'
        ? config.notifyOnSuccess
        : run.status === 'FAILED'
          ? config.notifyOnFailure
          : false;
    try {
      await this.notifications.notify({
        taskKey: definition.key,
        taskName: definition.name,
        workspaceId: config.workspaceId,
        runId: run.id,
        status: run.status as 'SUCCESS' | 'FAILED' | 'SKIPPED',
        resultSummary: run.resultSummary,
        durationMs: run.durationMs,
        failureReason: run.error,
        details,
        enabled,
      });
    } catch (error) {
      this.logger.warn(
        `Scheduled task notification failed: ${sanitizeOperationalError(error)}`,
      );
    }
  }
}

/** `startedAt` identifies the attempt: every takeover moves it forward. */
function attemptOf(run: { id: string; startedAt: Date }) {
  return { id: run.id, startedAt: run.startedAt };
}

export type ScheduledConfig = {
  id: string;
  taskKey: string;
  workspaceId: string | null;
  lockKey: string;
  enabled: boolean;
  schedule: unknown;
  notifyOnSuccess: boolean;
  notifyOnFailure: boolean;
  notificationChannel: 'SYSTEM_TELEGRAM_BOT';
  nextScheduledRunAt: Date | null;
  scheduledClaimOwner: string | null;
  scheduledClaimExpiresAt: Date | null;
  updatedAt: Date;
};

export type RunShape = {
  id: string;
  taskKey: string;
  workspaceId: string | null;
  scheduledFor: Date | null;
  trigger: 'SCHEDULE' | 'MANUAL';
  startedAt: Date;
  finishedAt: Date | null;
  status: 'RUNNING' | 'SUCCESS' | 'FAILED' | 'SKIPPED';
  durationMs: number | null;
  resultSummary: string | null;
  error: string | null;
  createdAt: Date;
};

export function toRunSummary(run: RunShape): ScheduledTaskRunSummary {
  return {
    id: run.id,
    taskKey: run.taskKey,
    workspaceId: run.workspaceId,
    scheduledFor: run.scheduledFor?.toISOString() ?? null,
    trigger: run.trigger,
    startedAt: run.startedAt.toISOString(),
    finishedAt: run.finishedAt?.toISOString() ?? null,
    status: run.status,
    durationMs: run.durationMs,
    resultSummary: run.resultSummary,
    error: run.error,
    createdAt: run.createdAt.toISOString(),
  };
}
