import {
  type Prisma,
  type WorkspaceJob as WorkspaceJobRow,
} from '@prisma/client';
import type { WorkspaceJobPhase } from '@telegram-system/shared';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  WorkspaceJobStop,
  type WorkspaceJobRunContext,
} from './workspace-job-registry.service';

export const WORKSPACE_JOB_LEASE_MS = 120_000;
const RENEW_AFTER_MS = 40_000;
const LEASE_MARGIN_MS = 15_000;
const PROGRESS_WRITE_GAP_MS = 1_000;

export type WorkspaceJobStopReason = 'cancel' | 'lease' | 'shutdown';

/**
 * One claimed job inside this process: its lease, its progress and the reason
 * to stop. Every write is fenced by the lease token, so an executor that lost
 * the job can neither move its progress nor finish it.
 *
 * A lease keeps two executors from driving one job; it does not make a remote
 * call safe to repeat. That is the handler's duty (see the registry port).
 */
export class WorkspaceJobRunSession {
  stop: WorkspaceJobStopReason | null;
  phase: string;
  completed: number;
  failed: number;
  private readonly token: string;
  private leaseUntil: number;
  private unsaved = false;
  private savedAt = 0;
  private renewTimer?: NodeJS.Timeout;
  private writes: Promise<unknown> = Promise.resolve();
  private closed = false;

  constructor(
    private readonly prisma: PrismaService,
    readonly row: WorkspaceJobRow,
    private readonly processStopping: () => boolean,
  ) {
    if (!row.leaseToken || !row.leaseUntil) {
      throw new Error('A run session needs a claimed job');
    }
    this.token = row.leaseToken;
    this.leaseUntil = row.leaseUntil.getTime();
    this.phase = row.phase;
    this.completed = row.progressCompleted;
    this.failed = row.failedCount;
    this.stop = row.cancelRequestedAt ? 'cancel' : null;
  }

  /** Matches the row only while this session still owns it. */
  get owned() {
    return { id: this.row.id, leaseToken: this.token };
  }

  context(): WorkspaceJobRunContext {
    return {
      job: this.row,
      checkpoint: () => this.checkpoint(),
      progress: (update) => this.progress(update),
    };
  }

  /** Called before every remote call; see the port for the contract. */
  async checkpoint() {
    if (this.processStopping()) this.stop ??= 'shutdown';
    const leaseEnding = Date.now() > this.leaseUntil - LEASE_MARGIN_MS;
    if (!this.stop && (leaseEnding || this.saveIsDue())) await this.save();
    if (this.stop) throw new WorkspaceJobStop(this.stop);
  }

  /** `completed` and `failed` only grow, so a resumed job never steps back. */
  async progress(update: {
    phase: WorkspaceJobPhase;
    completed: number;
    failed?: number;
  }) {
    const completed = Math.max(
      this.completed,
      Math.min(update.completed, this.row.progressTotal),
    );
    const failed = Math.max(this.failed, update.failed ?? 0);
    if (
      completed === this.completed &&
      failed === this.failed &&
      update.phase === this.phase
    ) {
      return;
    }
    Object.assign(this, { completed, failed, phase: update.phase });
    this.unsaved = true;
    // At most one write a second; the rest waits for the next checkpoint,
    // the lease renewal or the final write.
    if (this.saveIsDue()) await this.save();
  }

  requestCancel() {
    this.stop ??= 'cancel';
  }

  /** Keeps the lease through one long step until `close`. */
  keepAlive() {
    clearTimeout(this.renewTimer);
    if (this.closed || this.stop) return;
    this.renewTimer = setTimeout(() => {
      // A failed renewal is tried again while the lease still holds.
      void this.save().catch(() => this.keepAlive());
    }, RENEW_AFTER_MS);
    this.renewTimer.unref?.();
  }

  close() {
    this.closed = true;
    clearTimeout(this.renewTimer);
  }

  private saveIsDue() {
    return this.unsaved && Date.now() - this.savedAt >= PROGRESS_WRITE_GAP_MS;
  }

  /** Writes go one at a time, so an older snapshot never lands last. */
  private save() {
    const write = this.writes.then(() => this.write());
    this.writes = write.catch(() => undefined);
    return write;
  }

  /** One write: progress, a renewed lease, and the cancel flag read back. */
  private async write() {
    const leaseUntil = Date.now() + WORKSPACE_JOB_LEASE_MS;
    const withProgress = this.unsaved;
    const data: Prisma.WorkspaceJobUpdateManyMutationInput = {
      leaseUntil: new Date(leaseUntil),
      ...(withProgress
        ? {
            phase: this.phase,
            progressCompleted: this.completed,
            failedCount: this.failed,
          }
        : {}),
    };
    this.unsaved = false;
    this.savedAt = Date.now();
    const [row] = await this.prisma.workspaceJob
      .updateManyAndReturn({
        where: { ...this.owned, status: 'RUNNING' },
        data,
        select: { cancelRequestedAt: true },
      })
      .catch((error: unknown) => {
        this.unsaved ||= withProgress;
        throw error;
      });
    if (!row) this.stop = 'lease';
    else {
      this.leaseUntil = leaseUntil;
      if (row.cancelRequestedAt) this.stop ??= 'cancel';
    }
    this.keepAlive();
  }
}
