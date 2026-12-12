import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { Prisma, type WorkspaceJob as WorkspaceJobRow } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  WorkspaceJobRegistry,
  WorkspaceJobStop,
  type WorkspaceJobRunResult,
  type WorkspaceJobStopReason,
} from './workspace-job-registry.service';
import {
  WORKSPACE_JOB_LEASE_MS,
  WorkspaceJobRunSession,
} from './workspace-job-run-session';
import {
  nextAutoRetryAt,
  WORKSPACE_JOB_MAX_ATTEMPTS,
} from './workspace-job-retry';
import { WORKSPACE_JOB_RETENTION_MS } from './workspace-job.mapper';

const MAX_RUNNING = 3;
const MAX_FAILURES = 50;
const SHUTDOWN_WAIT_MS = 20_000;
const DRAIN_RETRY_MS = [15_000, 60_000, 300_000, 900_000];
const MAX_TIMER_MS = 3_600_000;

/** A code for the log; never the message, which may carry data. */
function errorCode(error: unknown) {
  if (!(error instanceof Error)) return 'unknown';
  const { code } = error as { code?: unknown };
  return typeof code === 'string' ? code : error.name;
}

/**
 * In-process executor of workspace jobs. It is woken only by an event: an
 * admitted job, a finished job, startup, or the single timer armed to the
 * nearest retry or foreign lease expiry. With no unfinished job it holds no
 * timer and makes no query.
 */
@Injectable()
export class WorkspaceJobRunner
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(WorkspaceJobRunner.name);
  private readonly running = new Map<
    string,
    { kind: string; session: WorkspaceJobRunSession; done: Promise<void> }
  >();
  /** Cancels that arrived while the claim of their job was in flight. */
  private readonly cancelled = new Set<string>();
  private timer?: NodeJS.Timeout;
  private draining?: Promise<void>;
  private again = false;
  private stopped = false;
  private drainFailures = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: WorkspaceJobRegistry,
  ) {}

  /** Picks up jobs a previous process left unfinished. */
  onApplicationBootstrap() {
    this.wake();
  }

  /**
   * Lets running steps end; each session then returns its job to the queue.
   * This must be the destroy hook: Nest runs every `onModuleDestroy` before
   * any `beforeApplicationShutdown`, and the global Prisma module, destroyed
   * last, disconnects in its own destroy hook.
   */
  async onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.timer);
    let giveUp: NodeJS.Timeout | undefined;
    const handedBack = async () => {
      // A claim in flight still starts its job, which stops at once.
      await this.draining;
      await Promise.allSettled(
        [...this.running.values()].map((entry) => entry.done),
      );
    };
    await Promise.race([
      handedBack(),
      new Promise((resolve) => {
        giveUp = setTimeout(resolve, SHUTDOWN_WAIT_MS);
      }),
    ]);
    clearTimeout(giveUp);
    if (this.running.size) {
      // These keep their lease; the next process continues them after it.
      const left = [...this.running].map(([id, { kind }]) => `${kind} ${id}`);
      this.logger.warn(`WORKSPACE_JOB_SHUTDOWN_TIMEOUT ${left.join(', ')}`);
    }
  }

  wake() {
    if (this.stopped || !this.registry.kinds().length) return;
    if (this.draining) {
      this.again = true;
      return;
    }
    this.draining = this.drain()
      .then(() => {
        this.drainFailures = 0;
      })
      .catch((error: unknown) => {
        // One line per series of failures; the pause grows to 15 minutes.
        if (!this.drainFailures) {
          this.logger.warn(`WORKSPACE_JOB_DRAIN_FAILED ${errorCode(error)}`);
        }
        const pause =
          DRAIN_RETRY_MS[
            Math.min(this.drainFailures, DRAIN_RETRY_MS.length - 1)
          ];
        this.drainFailures += 1;
        this.arm(Date.now() + pause);
      })
      .finally(() => {
        this.draining = undefined;
        this.cancelled.clear();
        if (this.again) {
          this.again = false;
          this.wake();
        }
      });
  }

  /** The cancel route flagged a job this process may be running. */
  notifyCancel(id: string) {
    const entry = this.running.get(id);
    if (entry) entry.session.requestCancel();
    else if (this.draining) this.cancelled.add(id);
  }

  private async drain() {
    while (!this.stopped && this.running.size < MAX_RUNNING) {
      const row = await this.claim();
      if (!row) return this.armNextDue();
      this.start(row);
    }
  }

  private scope(): Prisma.WorkspaceJobWhereInput {
    return {
      // Stated outright so the partial index of unfinished jobs applies.
      status: { in: ['QUEUED', 'RUNNING'] },
      kind: { in: this.registry.kinds() },
      id: { notIn: [...this.running.keys()] },
    };
  }

  /** Nearest deadline first, then oldest. */
  private async claim() {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const now = new Date();
      const due: Prisma.WorkspaceJobWhereInput = {
        ...this.scope(),
        OR: [
          {
            status: 'QUEUED',
            OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
          },
          { status: 'RUNNING', leaseUntil: { lt: now } },
        ],
      };
      const candidate = await this.prisma.workspaceJob.findFirst({
        where: due,
        orderBy: [
          { deadlineAt: { sort: 'asc', nulls: 'last' } },
          { createdAt: 'asc' },
        ],
        select: { id: true, startedAt: true },
      });
      if (!candidate) return null;
      // Conditional on the same filter: another process may have won.
      const [claimed] = await this.prisma.workspaceJob.updateManyAndReturn({
        where: { ...due, id: candidate.id },
        data: {
          status: 'RUNNING',
          leaseToken: randomUUID(),
          leaseUntil: new Date(now.getTime() + WORKSPACE_JOB_LEASE_MS),
          nextAttemptAt: null,
          startedAt: candidate.startedAt ?? now,
          attemptCount: { increment: 1 },
        },
      });
      if (claimed) return claimed;
    }
    // Lost every race while other jobs may be due: look again.
    this.again = true;
    return null;
  }

  /** One timer to the nearest instant at which a job can become claimable. */
  private async armNextDue() {
    const now = new Date();
    const next = await this.prisma.workspaceJob.aggregate({
      where: {
        ...this.scope(),
        OR: [
          { status: 'QUEUED', nextAttemptAt: { gt: now } },
          { status: 'RUNNING', leaseUntil: { gte: now } },
        ],
      },
      _min: { nextAttemptAt: true, leaseUntil: true },
    });
    const instants = [next._min.nextAttemptAt, next._min.leaseUntil]
      .filter((value): value is Date => value instanceof Date)
      .map((value) => value.getTime());
    this.arm(instants.length ? Math.min(...instants) : null);
  }

  private arm(at: number | null) {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (at === null || this.stopped) return;
    this.timer = setTimeout(
      () => {
        this.timer = undefined;
        this.wake();
      },
      // Node turns a delay above 24.8 days into one millisecond.
      Math.min(MAX_TIMER_MS, Math.max(1, at - Date.now() + 50)),
    );
    this.timer.unref?.();
  }

  private start(row: WorkspaceJobRow) {
    const session = new WorkspaceJobRunSession(
      this.prisma,
      row,
      () => this.stopped,
    );
    if (this.cancelled.has(row.id)) session.requestCancel();
    const done = this.execute(row, session)
      // The job keeps its lease and is picked up again when it runs out.
      .catch((error: unknown) =>
        this.logger.warn(
          `WORKSPACE_JOB_FINISH_FAILED ${row.kind} ${row.id} ${errorCode(error)}`,
        ),
      )
      .finally(() => {
        session.close();
        this.running.delete(row.id);
        this.wake();
      });
    this.running.set(row.id, { kind: row.kind, session, done });
  }

  private async execute(row: WorkspaceJobRow, session: WorkspaceJobRunSession) {
    const began = Date.now();
    let result: WorkspaceJobRunResult | null = null;
    let stop: WorkspaceJobStopReason | null = null;
    try {
      // Also ends a job that keeps taking its process down.
      if (row.attemptCount > WORKSPACE_JOB_MAX_ATTEMPTS) {
        throw new Error('Workspace job attempts are used up');
      }
      const handler = this.registry.get(row.kind);
      if (!handler) throw new Error(`No handler for ${row.kind}`);
      result = await handler.run(session.context());
    } catch (error) {
      stop =
        session.stop ??
        (error instanceof WorkspaceJobStop ? error.reason : null);
      if (!stop) {
        this.logger.error(
          `Workspace job ${row.kind} ${row.id} failed`,
          error instanceof Error ? error.stack : undefined,
        );
      }
    }
    // An unexpected error and an unconfirmed lease are infrastructure
    // failures: the job runs again after a pause, or fails for good.
    const broken = !result && (!stop || stop === 'infra');
    const retryAt = broken ? nextAutoRetryAt(row, Date.now()) : null;
    if (broken && !retryAt) {
      result = { status: 'FAILED', errorCode: 'WORKSPACE_JOB_FAILED' };
    }
    const status = result?.status ?? (stop === 'cancel' ? 'CANCELLED' : null);
    let saved = false;
    if (status) {
      const failures = result?.failures ?? [];
      const finishedAt = new Date();
      saved = await session.release({
        status,
        failedCount: Math.max(session.failedSteps, failures.length),
        failures: failures.slice(
          0,
          MAX_FAILURES,
        ) as unknown as Prisma.InputJsonValue,
        errorCode: result?.errorCode ?? null,
        finishedAt,
        expiresAt: new Date(finishedAt.getTime() + WORKSPACE_JOB_RETENTION_MS),
        // A partial or failed job keeps its payload: retry needs it.
        ...(status === 'SUCCEEDED' || status === 'CANCELLED'
          ? { payload: Prisma.DbNull }
          : {}),
      });
    } else if (stop !== 'lease') {
      // Back to the queue: at once on shutdown, after the pause otherwise.
      saved = await session.release({
        status: 'QUEUED',
        nextAttemptAt: retryAt,
      });
    }
    const outcome = saved ? (status ?? 'REQUEUED') : 'LEASE_LOST';
    this.logger.log(
      `Workspace job ${row.kind} ${row.id}: ${outcome}, ` +
        `${session.completed}/${row.progressTotal} done, ` +
        `${session.failedSteps} failed, ${Date.now() - began} ms`,
    );
  }
}
