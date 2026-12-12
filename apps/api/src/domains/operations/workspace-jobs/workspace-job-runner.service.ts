import {
  type BeforeApplicationShutdown,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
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
import { WORKSPACE_JOB_RETENTION_MS } from './workspace-job.mapper';

const MAX_RUNNING = 3;
const MAX_FAILURES = 50;
const SHUTDOWN_WAIT_MS = 20_000;
const RETRY_DRAIN_MS = 15_000;

/**
 * In-process executor of workspace jobs. It is woken only by an event: an
 * admitted job, a finished job, startup, or the single timer armed to the
 * nearest retry or foreign lease expiry. With no unfinished job it holds no
 * timer and makes no query.
 */
@Injectable()
export class WorkspaceJobRunner
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  private readonly logger = new Logger(WorkspaceJobRunner.name);
  private readonly running = new Map<
    string,
    { session: WorkspaceJobRunSession; done: Promise<void> }
  >();
  private timer?: NodeJS.Timeout;
  private draining = false;
  private again = false;
  private stopped = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: WorkspaceJobRegistry,
  ) {}

  /** Picks up jobs a previous process left unfinished. */
  onApplicationBootstrap() {
    this.wake();
  }

  /** Lets running steps end; each session then returns its job to the queue. */
  async beforeApplicationShutdown() {
    this.stopped = true;
    clearTimeout(this.timer);
    const pending = [...this.running.values()].map((entry) => entry.done);
    if (!pending.length) return;
    let giveUp: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.allSettled(pending),
      new Promise((resolve) => {
        giveUp = setTimeout(resolve, SHUTDOWN_WAIT_MS);
      }),
    ]);
    clearTimeout(giveUp);
  }

  wake() {
    if (this.stopped || !this.registry.kinds().length) return;
    if (this.draining) {
      this.again = true;
      return;
    }
    this.draining = true;
    void this.drain()
      .catch(() => {
        this.logger.warn('WORKSPACE_JOB_DRAIN_FAILED');
        this.arm(Date.now() + RETRY_DRAIN_MS);
      })
      .finally(() => {
        this.draining = false;
        if (this.again) {
          this.again = false;
          this.wake();
        }
      });
  }

  /** The cancel route flagged a job this process may be running. */
  notifyCancel(id: string) {
    this.running.get(id)?.session.requestCancel();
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
        },
      });
      if (claimed) return claimed;
    }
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
      Math.max(1, at - Date.now() + 50),
    );
    this.timer.unref?.();
  }

  private start(row: WorkspaceJobRow) {
    const session = new WorkspaceJobRunSession(
      this.prisma,
      row,
      () => this.stopped,
    );
    const done = this.execute(row, session)
      // The job keeps its lease and is picked up again when it runs out.
      .catch(() => this.logger.warn('WORKSPACE_JOB_FINISH_FAILED'))
      .finally(() => {
        session.close();
        this.running.delete(row.id);
        this.wake();
      });
    this.running.set(row.id, { session, done });
  }

  private async execute(row: WorkspaceJobRow, session: WorkspaceJobRunSession) {
    const began = Date.now();
    let result: WorkspaceJobRunResult | null = null;
    let stop: WorkspaceJobStopReason | null = null;
    try {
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
        result = { status: 'FAILED', errorCode: 'WORKSPACE_JOB_FAILED' };
      }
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
      // Shutdown, or a lease that could not be confirmed: back to the queue.
      saved = await session.release({ status: 'QUEUED' });
    }
    const outcome = saved ? (status ?? 'REQUEUED') : 'LEASE_LOST';
    this.logger.log(
      `Workspace job ${row.kind} ${row.id}: ${outcome}, ` +
        `${session.completed}/${row.progressTotal} done, ` +
        `${session.failedSteps} failed, ${Date.now() - began} ms`,
    );
  }
}
