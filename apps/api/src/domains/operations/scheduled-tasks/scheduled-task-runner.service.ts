import {
  ConflictException,
  forwardRef,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import type {
  ScheduledTaskRunSummary,
  ScheduledTaskSchedule,
} from '@telegram-system/shared';
import type { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { sanitizeOperationalError } from '../../../common/security/operational-error';
import { PrismaService } from '../../../prisma/prisma.service';
import { computeNextRunAt } from './schedule-utils';
import {
  readScheduledTaskClock,
  ScheduledTaskLockService,
} from './scheduled-task-lock.service';
import { ScheduledTaskNotificationsService } from './scheduled-task-notifications.service';
import type { ScheduledTaskDefinition } from './scheduled-task.types';

const CLAIM_TTL_MS = 10 * 60_000;
const RENEWAL_INTERVAL_MS = 60_000;

type TaskAttempt = {
  config: ScheduledConfig;
  ownerId: string;
  scheduledFor: Date | null;
};

type LockedOccurrence = Pick<
  ScheduledConfig,
  | 'nextScheduledRunAt'
  | 'scheduledClaimOwner'
  | 'scheduledClaimExpiresAt'
  | 'enabled'
>;

function isLiveOccurrence(
  attempt: TaskAttempt,
  occurrence: LockedOccurrence | null,
  now: Date,
) {
  if (!attempt.scheduledFor) return true;
  return Boolean(
    occurrence?.enabled &&
    occurrence.scheduledClaimOwner === attempt.ownerId &&
    occurrence.scheduledClaimExpiresAt &&
    occurrence.scheduledClaimExpiresAt > now &&
    occurrence.nextScheduledRunAt?.getTime() === attempt.scheduledFor.getTime(),
  );
}

@Injectable()
export class ScheduledTaskRunnerService {
  private readonly logger = new Logger(ScheduledTaskRunnerService.name);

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
    const scheduledFor = config.nextScheduledRunAt;
    if (!scheduledFor) return null;
    const attempt = { config, ownerId: randomUUID(), scheduledFor };
    if (!(await this.acquireLock(definition, attempt))) return null;
    try {
      const admission = await this.withLockedAttempt(
        attempt,
        async (tx, now, expiresAt) => {
          const claimed = await tx.scheduledTaskConfig.updateMany({
            where: {
              id: config.id,
              updatedAt: config.updatedAt,
              enabled: true,
              nextScheduledRunAt: scheduledFor,
              OR: [
                { scheduledClaimExpiresAt: null },
                { scheduledClaimExpiresAt: { lte: now } },
              ],
            },
            data: {
              scheduledClaimOwner: attempt.ownerId,
              scheduledClaimExpiresAt: expiresAt,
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
          if (existing && existing.status !== 'RUNNING') {
            await this.advanceOccurrence(tx, definition, attempt, now);
            return { run: existing, alreadyCompleted: true };
          }
          const run = existing
            ? await tx.scheduledTaskRun.update({
                where: { id: existing.id },
                data: { startedAt: now, finishedAt: null, error: null },
              })
            : await tx.scheduledTaskRun.create({
                data: {
                  taskKey: definition.key,
                  workspaceId: config.workspaceId,
                  scheduledTaskConfigId: config.id,
                  scheduledFor,
                  trigger: 'SCHEDULE',
                  status: 'RUNNING',
                  startedAt: now,
                },
              });
          return { run, alreadyCompleted: false };
        },
      );
      if (!admission) return null;
      if (admission.alreadyCompleted) return toRunSummary(admission.run);
      return await this.executeClaimed(definition, attempt, admission.run);
    } finally {
      await this.locks.release(config.lockKey, attempt.ownerId);
    }
  }

  async executeManual(
    definition: ScheduledTaskDefinition,
    config: ScheduledConfig,
  ) {
    const attempt = { config, ownerId: randomUUID(), scheduledFor: null };
    if (!(await this.acquireLock(definition, attempt)))
      throw new ConflictException('Scheduled task is already running');
    try {
      const run = await this.withLockedAttempt(attempt, (tx, now) =>
        tx.scheduledTaskRun.create({
          data: {
            taskKey: definition.key,
            workspaceId: config.workspaceId,
            trigger: 'MANUAL',
            status: 'RUNNING',
            startedAt: now,
          },
        }),
      );
      if (!run)
        throw new ConflictException('Scheduled task execution lease was lost');
      const result = await this.executeClaimed(definition, attempt, run);
      if (!result)
        throw new ConflictException('Scheduled task execution lease was lost');
      return result;
    } finally {
      await this.locks.release(config.lockKey, attempt.ownerId);
    }
  }

  private acquireLock(
    definition: ScheduledTaskDefinition,
    attempt: TaskAttempt,
  ) {
    return this.locks.acquire({
      lockKey: attempt.config.lockKey,
      taskKey: definition.key,
      workspaceId: attempt.config.workspaceId,
      ownerId: attempt.ownerId,
      ttlMs: CLAIM_TTL_MS,
    });
  }

  private withLockedAttempt<T>(
    attempt: TaskAttempt,
    use: (
      tx: Prisma.TransactionClient,
      now: Date,
      expiresAt: Date,
      config: LockedOccurrence | null,
    ) => Promise<T>,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const { config, ownerId, scheduledFor } = attempt;
      const expiresAt = await this.locks.lockAttempt(
        tx,
        config.lockKey,
        ownerId,
      );
      if (!expiresAt) return null;
      let occurrence: LockedOccurrence | null = null;
      if (scheduledFor) {
        const [row] = await tx.$queryRaw<LockedOccurrence[]>`
          SELECT "nextScheduledRunAt", "scheduledClaimOwner", "scheduledClaimExpiresAt", "enabled"
          FROM "ScheduledTaskConfig"
          WHERE "id" = ${config.id} AND "lockKey" = ${config.lockKey}
          FOR UPDATE
        `;
        if (!row) return null;
        occurrence = row;
      }
      // Read the clock after both row locks, since obtaining either may wait.
      const now = await readScheduledTaskClock(tx);
      if (expiresAt <= now) return null;
      return use(tx, now, expiresAt, occurrence);
    });
  }

  private async executeClaimed(
    definition: ScheduledTaskDefinition,
    attempt: TaskAttempt,
    run: RunShape,
  ) {
    const outcome = await this.runDefinition(definition, attempt);
    const persisted = await this.withLockedAttempt(
      attempt,
      async (tx, now, _expiresAt, config) => {
        if (!isLiveOccurrence(attempt, config, now)) return null;
        const saved = await tx.scheduledTaskRun.update({
          where: { id: run.id },
          data: { ...outcome.runData, finishedAt: now },
        });
        if (attempt.scheduledFor)
          await this.advanceOccurrence(tx, definition, attempt, now);
        return saved;
      },
    );
    if (!persisted) return null;
    await this.notifySafely(
      definition,
      attempt.config,
      persisted,
      outcome.details,
    );
    return toRunSummary(persisted);
  }

  private async runDefinition(
    definition: ScheduledTaskDefinition,
    attempt: TaskAttempt,
  ) {
    const startedAt = Date.now();
    let renewalPending = false;
    let finished = false;
    const renewal = setInterval(() => {
      if (renewalPending) return;
      renewalPending = true;
      void this.renewClaim(attempt)
        .then((renewed) => {
          if (renewed || finished) return;
          clearInterval(renewal);
          this.logger.warn('Scheduled task execution lease was lost');
        })
        .catch((error) =>
          this.logger.warn(
            `Scheduled task claim renewal failed: ${sanitizeOperationalError(error)}`,
          ),
        )
        .finally(() => {
          renewalPending = false;
        });
    }, RENEWAL_INTERVAL_MS);
    renewal.unref?.();
    try {
      const result = await definition.execute({
        taskKey: definition.key,
        workspaceId: attempt.config.workspaceId,
        trigger: attempt.scheduledFor ? 'SCHEDULE' : 'MANUAL',
      });
      return {
        runData: {
          status: result?.skipped ? ('SKIPPED' as const) : ('SUCCESS' as const),
          durationMs: Date.now() - startedAt,
          resultSummary: result?.summary ?? null,
          error: null,
        },
        details: result?.details,
      };
    } catch (error) {
      return {
        runData: {
          status: 'FAILED' as const,
          durationMs: Date.now() - startedAt,
          error: sanitizeOperationalError(error),
        },
        details: undefined,
      };
    } finally {
      finished = true;
      clearInterval(renewal);
    }
  }

  private renewClaim(attempt: TaskAttempt) {
    return this.withLockedAttempt(
      attempt,
      async (tx, now, _expiresAt, config) => {
        if (!isLiveOccurrence(attempt, config, now)) return false;
        const expiresAt = new Date(now.getTime() + CLAIM_TTL_MS);
        const lease = await tx.scheduledTaskLease.updateMany({
          where: { lockKey: attempt.config.lockKey, ownerId: attempt.ownerId },
          data: { expiresAt },
        });
        if (lease.count !== 1) return false;
        if (attempt.scheduledFor) {
          await tx.scheduledTaskConfig.update({
            where: { id: attempt.config.id },
            data: { scheduledClaimExpiresAt: expiresAt },
          });
        }
        return true;
      },
    );
  }

  private async advanceOccurrence(
    tx: Prisma.TransactionClient,
    definition: ScheduledTaskDefinition,
    attempt: TaskAttempt,
    now: Date,
  ) {
    const { config, ownerId, scheduledFor } = attempt;
    const advanced = await tx.scheduledTaskConfig.updateMany({
      where: {
        id: config.id,
        nextScheduledRunAt: scheduledFor,
        scheduledClaimOwner: ownerId,
        scheduledClaimExpiresAt: { gt: now },
      },
      data: {
        nextScheduledRunAt: definition.dueDriven
          ? null
          : computeNextRunAt(config.schedule as ScheduledTaskSchedule, now),
        scheduledClaimOwner: null,
        scheduledClaimExpiresAt: null,
      },
    });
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
