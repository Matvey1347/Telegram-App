import type { Prisma, WorkspaceJob as WorkspaceJobRow } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  WorkspaceJobStop,
  type WorkspaceJobKeepingContext,
  type WorkspaceJobStopReason,
} from './workspace-job-registry.service';

export const WORKSPACE_JOB_LEASE_MS = 120_000;
const RENEW_AFTER_MS = 40_000;
const LEASE_MARGIN_MS = 15_000;
const PROGRESS_WRITE_GAP_MS = 1_000;
const CONFIRM_AFTER_MS = 5_000;

/**
 * One claimed job inside this process: its lease, its progress and the reason
 * to stop. Every write is fenced by the lease token, so an executor that lost
 * the job can neither move its progress nor finish it. The runner ends every
 * session with `release` or `close`.
 *
 * A lease keeps two executors from driving one job; it does not make a remote
 * call safe to repeat. That is the handler's duty (see the registry port).
 *
 * The lease is measured by the application clock, here and at claim time; the
 * margin covers a clock difference between processes of up to 15 seconds.
 */
export class WorkspaceJobRunSession {
  private stopReason: WorkspaceJobStopReason | null;
  private phase: string;
  private done: number;
  private failed: number;
  private readonly token: string;
  private leaseUntil: number;
  private unsaved = false;
  private kept?: { payload: Prisma.InputJsonValue; saved: boolean };
  /** Last write attempt. The claim itself counts, minus one progress gap. */
  private triedAt = Date.now() - PROGRESS_WRITE_GAP_MS;
  private renewTimer?: NodeJS.Timeout;
  private writes: Promise<unknown> = Promise.resolve();
  private closed = false;
  private stepOpen = false;
  private returned = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly row: WorkspaceJobRow,
    private readonly processStopping: () => boolean,
  ) {
    if (!row.leaseToken || !row.leaseUntil) {
      throw new Error('A run session needs a claimed job');
    }
    this.token = row.leaseToken;
    this.leaseUntil = row.leaseUntil.getTime();
    this.phase = row.phase;
    this.done = row.progressCompleted;
    this.failed = row.failedCount;
    this.stopReason = row.cancelRequestedAt ? 'cancel' : null;
    this.keepAlive();
  }

  get stop() {
    return this.stopReason;
  }

  get completed() {
    return this.done;
  }

  get failedSteps() {
    return this.failed;
  }

  /** The payload as the handler left it. */
  get payload(): unknown {
    return this.kept ? this.kept.payload : this.row.payload;
  }

  /**
   * A checkpoint was passed and no progress reported since: a remote call
   * may have happened, with an outcome nobody recorded.
   */
  get stepInFlight() {
    return this.stepOpen;
  }

  context(): WorkspaceJobKeepingContext {
    const { row } = this;
    return {
      job: {
        id: row.id,
        workspaceId: row.workspaceId,
        actorUserId: row.actorUserId,
        subjectType: row.subjectType,
        subjectId: row.subjectId,
        payload: row.payload,
        progressTotal: row.progressTotal,
        deadlineAt: row.deadlineAt,
        attemptCount: row.attemptCount,
      },
      checkpoint: () => this.checkpoint(),
      progress: (update) => this.progress(update),
      keep: (payload) => {
        this.kept = { payload, saved: false };
        this.unsaved = true;
      },
    };
  }

  async checkpoint() {
    if (this.closed) throw new WorkspaceJobStop(this.stopReason ?? 'closed');
    if (this.processStopping()) this.stopReason ??= 'shutdown';
    if (!this.stopReason) {
      const sinceWrite = Date.now() - this.triedAt;
      if (Date.now() > this.leaseUntil - LEASE_MARGIN_MS) {
        // No remote call on a lease that could not be confirmed.
        await this.save().catch(() => (this.stopReason ??= 'infra'));
      } else if (this.saveIsDue() || sinceWrite >= CONFIRM_AFTER_MS) {
        // Also how a cancel requested through another process is noticed
        // while no progress is being written.
        await this.save().catch(() => undefined);
      }
    }
    if (this.stopReason) throw new WorkspaceJobStop(this.stopReason);
    this.stepOpen = true;
  }

  async progress(update: {
    phase: string;
    completed: number;
    failed?: number;
  }) {
    this.stepOpen = false;
    if (this.closed) return;
    const count = (value: number | undefined, floor: number) =>
      typeof value === 'number' && Number.isFinite(value)
        ? Math.max(floor, Math.min(Math.trunc(value), this.row.progressTotal))
        : floor;
    const done = count(update.completed, this.done);
    const failed = count(update.failed, this.failed);
    if (
      done === this.done &&
      failed === this.failed &&
      update.phase === this.phase
    ) {
      return;
    }
    Object.assign(this, { done, failed, phase: update.phase });
    this.unsaved = true;
    // At most one write a second; the rest waits for the next checkpoint,
    // the lease renewal or the final write. A failed write is not the step's
    // failure: the value stays pending.
    if (this.saveIsDue()) await this.save().catch(() => undefined);
  }

  get attemptReturned() {
    return this.returned;
  }

  /**
   * The process is being stopped while a long step runs: the job keeps its
   * lease, and the claim that ends this way is not a failed attempt.
   */
  async returnAttempt() {
    this.returned = true;
    await this.prisma.workspaceJob.updateMany({
      where: this.owned,
      data: { attemptCount: { decrement: 1 } },
    });
  }

  requestCancel() {
    this.stopReason ??= 'cancel';
  }

  /**
   * The session's last write, after every pending one: an outcome, or a
   * return to the queue. Carries the progress still held back. Answers
   * `false` when the job is no longer ours.
   */
  async release(outcome: Prisma.WorkspaceJobUpdateManyMutationInput) {
    this.close();
    await this.writes;
    const { count } = await this.prisma.workspaceJob.updateMany({
      where: this.owned,
      data: {
        ...this.progressData(),
        ...(this.kept?.saved === false && { payload: this.kept.payload }),
        ...outcome,
        leaseToken: null,
        leaseUntil: null,
      },
    });
    return count > 0;
  }

  close() {
    this.closed = true;
    clearTimeout(this.renewTimer);
  }

  /** Matches the row only while this session still owns it. */
  private get owned() {
    return { id: this.row.id, leaseToken: this.token, status: 'RUNNING' };
  }

  private progressData() {
    return {
      phase: this.phase,
      progressCompleted: this.done,
      failedCount: this.failed,
    };
  }

  /**
   * Keeps the lease while one step runs longer than 40 seconds. Cancel and
   * shutdown only forbid the next step, so the running one keeps its lease;
   * a failed renewal is tried again while the lease still holds.
   */
  private keepAlive() {
    clearTimeout(this.renewTimer);
    if (this.closed || this.stopReason === 'lease') return;
    this.renewTimer = setTimeout(() => {
      void this.save().catch(() => this.keepAlive());
    }, RENEW_AFTER_MS);
    this.renewTimer.unref?.();
  }

  private saveIsDue() {
    return this.unsaved && Date.now() - this.triedAt >= PROGRESS_WRITE_GAP_MS;
  }

  /** Writes go one at a time, so an older snapshot never lands last. */
  private save() {
    this.triedAt = Date.now();
    const write = this.writes.then(() => this.write());
    this.writes = write.catch(() => undefined);
    return write;
  }

  /** One write: progress, a renewed lease, and the cancel flag read back. */
  private async write() {
    if (this.closed) return;
    const leaseUntil = Date.now() + WORKSPACE_JOB_LEASE_MS;
    const withProgress = this.unsaved;
    this.unsaved = false;
    const kept = this.kept?.saved === false ? this.kept : null;
    if (kept) kept.saved = true;
    const [row] = await this.prisma.workspaceJob
      .updateManyAndReturn({
        where: this.owned,
        data: {
          leaseUntil: new Date(leaseUntil),
          ...(withProgress ? this.progressData() : {}),
          ...(kept && { payload: kept.payload }),
        },
        select: { cancelRequestedAt: true },
      })
      .catch((error: unknown) => {
        this.unsaved ||= withProgress;
        if (kept) kept.saved = false;
        throw error;
      });
    if (!row) this.stopReason = 'lease';
    else {
      this.leaseUntil = leaseUntil;
      if (row.cancelRequestedAt) this.stopReason ??= 'cancel';
    }
    this.keepAlive();
  }
}
