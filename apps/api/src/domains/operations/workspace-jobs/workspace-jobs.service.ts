import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { Prisma, type WorkspaceJob as WorkspaceJobRow } from '@prisma/client';
import type {
  WorkspaceJob,
  WorkspaceJobAdmission,
  WorkspaceJobList,
  WorkspaceJobKind,
  WorkspaceJobPhase,
  WorkspaceJobSubject,
} from '@telegram-system/shared';
import { createHash } from 'node:crypto';
import {
  badRequest,
  notFound,
} from '../../../common/http/structured-http-error';
import { ResponseCacheService } from '../../../common/response-cache.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  WorkspaceJobRegistry,
  type WorkspaceJobWriter,
} from './workspace-job-registry.service';
import {
  requeued,
  WORKSPACE_JOB_ATTEMPTS_EXHAUSTED,
} from './workspace-job-retry';
import { WorkspaceJobRunner } from './workspace-job-runner.service';
import { conflict } from './workspace-job-conflict';
import { finalResult } from './workspace-job-result';
import { stableJson } from './workspace-job-fingerprint';
import {
  isActiveWorkspaceJob,
  toWorkspaceJob,
  WORKSPACE_JOB_RETENTION_MS,
  type WorkspaceJobView,
} from './workspace-job.mapper';

export type WorkspaceJobRequestIdentity = {
  workspaceId: string;
  actorUserId: string;
  kind: WorkspaceJobKind;
  /** The request's `Idempotency-Key` header. */
  idempotencyKey: string | undefined;
  /** Request body; the same key with another body is a conflict. */
  fingerprint: unknown;
  /** Known up front on edit routes; a create route learns it from its own write. */
  subject?: Pick<WorkspaceJobSubject, 'type' | 'id'> | null;
};

export type WorkspaceJobAdmissionInput = WorkspaceJobRequestIdentity & {
  subject: WorkspaceJobSubject | null;
  /** Only what domain records do not already hold. */
  payload?: Prisma.InputJsonValue | null;
  total: number;
  phase: WorkspaceJobPhase;
  /** Earliest publication instant among the job's steps. */
  deadlineAt?: Date | null;
  /**
   * Writes of the item that must stand or fall with the job row: run with
   * the job's own client, so a refused job leaves the item unchanged.
   */
  prepare?: (db: WorkspaceJobWriter) => Promise<unknown>;
};

const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,64}$/;
const ACTIVE = ['QUEUED', 'RUNNING'];
/**
 * A payload may weigh hundreds of kilobytes and a job is polled every few
 * seconds, so no read of this service loads it, nor the step results.
 */
const NO_PAYLOAD = { payload: true, result: true } as const;
const VIEW = { payload: true, result: true, payloadHash: true } as const;

/**
 * Admission order for a section controller:
 * 1. `findReplay` before any write of its own: a repeated request returns the
 *    existing job, a reused key fails before a domain record is created;
 * 2. the section's own atomic writes;
 * 3. `admit`.
 */
@Injectable()
export class WorkspaceJobsService {
  private readonly logger = new Logger(WorkspaceJobsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly workspace: WorkspaceService,
    private readonly registry: WorkspaceJobRegistry,
    private readonly runner: WorkspaceJobRunner,
    private readonly cache: ResponseCacheService,
  ) {}

  async findReplay(
    request: WorkspaceJobRequestIdentity,
  ): Promise<WorkspaceJobAdmission | null> {
    const identity = this.identify(request);
    const row = await this.prisma.workspaceJob.findUnique({
      where: { workspaceId_idempotencyKey: identity.byKey },
      omit: NO_PAYLOAD,
    });
    return row ? this.replay(row, request, identity.payloadHash) : null;
  }

  async admit(
    input: WorkspaceJobAdmissionInput,
    retried = false,
  ): Promise<WorkspaceJobAdmission> {
    const { byKey, payloadHash } = this.identify(input);
    const existing = await this.prisma.workspaceJob.findUnique({
      where: { workspaceId_idempotencyKey: byKey },
      omit: NO_PAYLOAD,
    });
    if (existing) return this.replay(existing, input, payloadHash);
    try {
      const item = { ...input, subjectId: input.subject?.id };
      const created = await this.registry.activate(
        item,
        this.prisma,
        async (db) => {
          await input.prepare?.(db);
          return db.workspaceJob.create({
            data: {
              ...byKey,
              actorUserId: input.actorUserId,
              kind: input.kind,
              payloadHash,
              subjectType: input.subject?.type ?? null,
              subjectId: input.subject?.id ?? null,
              subjectTitle: input.subject?.title.slice(0, 200) ?? null,
              payload: input.payload ?? Prisma.DbNull,
              phase: input.phase,
              progressTotal: input.total,
              deadlineAt: input.deadlineAt ?? null,
            },
            omit: VIEW,
          });
        },
      );
      // Other members read the subject with its job from now on.
      this.cache.clearWorkspace(input.workspaceId);
      this.runner.wake();
      return { job: this.shape(created), replayed: false };
    } catch (error) {
      if (
        !(error instanceof Prisma.PrismaClientKnownRequestError) ||
        error.code !== 'P2002'
      ) {
        throw error;
      }
      // Either a concurrent request with the same key won the insert, or the
      // subject already has an active job.
      const raced = await this.prisma.workspaceJob.findUnique({
        where: { workspaceId_idempotencyKey: byKey },
        omit: NO_PAYLOAD,
      });
      if (raced) return this.replay(raced, input, payloadHash);
      const busy = await this.busySubject(input.workspaceId, input.subject);
      // The blocking job finished between the insert and this read.
      if (!busy && !retried) return this.admit(input, true);
      this.runner.wake();
      throw conflict(
        'WORKSPACE_JOB_SUBJECT_BUSY',
        'Another job is already running for this item',
        busy?.id,
      );
    }
  }

  /** The kept outcome of each step; `null` until the job has finished. */
  async result(workspaceId: string, id: string) {
    const row = await this.prisma.workspaceJob.findFirst({
      where: { id, workspaceId, status: { notIn: ACTIVE } },
      select: { result: true },
    });
    return row?.result ?? null;
  }

  /**
   * Refuses while the item has an unfinished job. For the routes that change
   * an item outside a job: the job owns the item until it ends.
   */
  async assertSubjectIdle(
    userId: string,
    subject: Pick<WorkspaceJobSubject, 'type' | 'id'>,
  ) {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(userId);
    await this.assertSubjectIdleIn(this.prisma, workspaceId, subject);
  }

  /**
   * The same refusal as a statement of the caller's transaction: it begins
   * under the lock the caller holds and needs no second connection.
   */
  async assertSubjectIdleIn(
    db: WorkspaceJobWriter,
    workspaceId: string,
    subject: Pick<WorkspaceJobSubject, 'type' | 'id'>,
  ) {
    const busy = await this.busySubject(workspaceId, subject, db);
    if (busy) {
      throw conflict(
        'WORKSPACE_JOB_SUBJECT_BUSY',
        'Another job is already running for this item',
        busy.id,
      );
    }
  }

  async get(userId: string, id: string): Promise<WorkspaceJob> {
    const { row, canManage } = await this.visible(userId, id, 'view');
    // A flagged job whose executor is gone ends when its kind has no executor
    // in this build to end it: it must not hold its subject for good. Asked
    // only once the lease has run out, so polling adds no query before that.
    const now = new Date();
    const abandoned =
      row.status === 'RUNNING' &&
      row.cancelRequestedAt &&
      row.leaseUntil &&
      row.leaseUntil < now &&
      !this.registry.get(row.kind) &&
      (await this.endWithoutExecutor(row, now));
    if (!abandoned) return this.shape(row, canManage);
    const ended = await this.prisma.workspaceJob.findFirst({
      where: { id, workspaceId: row.workspaceId },
      omit: VIEW,
    });
    return this.shape(ended ?? row, canManage);
  }

  /**
   * The author's unfinished jobs and finished ones they have not seen yet.
   * Unfinished come first, so unseen results never push a live job out.
   */
  async listActive(userId: string, scope?: string): Promise<WorkspaceJobList> {
    if (scope !== undefined && scope !== 'active') {
      throw badRequest(
        'WORKSPACE_JOB_SCOPE_UNSUPPORTED',
        'Only scope=active is available',
      );
    }
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(userId);
    const rows = await this.prisma.workspaceJob.findMany({
      where: { workspaceId, actorUserId: userId, acknowledgedAt: null },
      orderBy: [
        { finishedAt: { sort: 'desc', nulls: 'first' } },
        { createdAt: 'desc' },
      ],
      take: 20,
      omit: VIEW,
    });
    return { items: rows.map((row) => this.shape(row)) };
  }

  async cancel(userId: string, id: string): Promise<WorkspaceJob> {
    const { row: found } = await this.visible(userId, id, 'manage');
    const { workspaceId } = found;
    const now = new Date();
    // A job without an executor ends at once. A running one is only flagged;
    // its executor stops before the next step.
    const ended = await this.endWithoutExecutor(found, now);
    if (!ended) {
      await this.prisma.workspaceJob.updateMany({
        where: { id, workspaceId, status: 'RUNNING', cancelRequestedAt: null },
        data: { cancelRequestedAt: now },
      });
    }
    // Stops before the next step if the job runs in this process, also when
    // it lost its lease while the process stayed alive.
    this.runner.notifyCancel(id);
    const row = await this.prisma.workspaceJob.findFirst({
      where: { id, workspaceId },
      omit: VIEW,
    });
    // The flag alone proves nothing: a flagged job may still have finished.
    const accepted =
      row &&
      (row.status === 'CANCELLED' ||
        (isActiveWorkspaceJob(row.status) && row.cancelRequestedAt));
    if (!accepted) {
      throw conflict(
        'WORKSPACE_JOB_NOT_CANCELLABLE',
        'This job has already finished',
      );
    }
    return this.shape(row);
  }

  /**
   * Cancels a job that no executor holds: a queued one, or a running one
   * whose lease ran out. A live executor renews the lease; one that could not
   * (a paused process, a database it cannot reach) stops at its next write,
   * but the step it is in may still complete. This is the same assumption the
   * runner makes when it takes over a job with an expired lease.
   */
  private async endWithoutExecutor(
    job: Pick<
      WorkspaceJobRow,
      | 'id'
      | 'workspaceId'
      | 'kind'
      | 'status'
      | 'subjectId'
      | 'cancelRequestedAt'
    >,
    now: Date,
  ) {
    const { id, workspaceId } = job;
    const stored =
      this.registry.get(job.kind)?.result &&
      (await this.prisma.workspaceJob.findFirst({
        where: { id, workspaceId },
        select: { payload: true },
      }));
    const result = stored
      ? await finalResult(this.registry, { ...job, ...stored }, null)
      : {};
    const { count } = await this.prisma.workspaceJob.updateMany({
      where: {
        id,
        workspaceId,
        OR: [
          { status: 'QUEUED' },
          { status: 'RUNNING', leaseUntil: { lt: now } },
        ],
      },
      data: {
        status: 'CANCELLED',
        ...result,
        cancelRequestedAt: job.cancelRequestedAt ?? now,
        finishedAt: now,
        expiresAt: new Date(now.getTime() + WORKSPACE_JOB_RETENTION_MS),
        nextAttemptAt: null,
        leaseToken: null,
        leaseUntil: null,
        payload: Prisma.DbNull,
      },
    });
    if (count) this.cache.clearWorkspace(workspaceId);
    if (count && job.status === 'RUNNING') {
      // Its last step may have happened without a record of the outcome.
      this.logger.warn(
        `WORKSPACE_JOB_CANCELLED_WITHOUT_EXECUTOR ${job.kind} ${id}`,
      );
    }
    return count > 0;
  }

  /**
   * Returns a partial or failed job to the queue under the same id. The
   * handler works out the remaining steps from domain records, so progress
   * is kept and nothing already done is sent again. The job stays its
   * author's; the right of whoever asks is checked here.
   */
  async retry(
    userId: string,
    id: string,
    again = false,
  ): Promise<WorkspaceJob> {
    const { row: found } = await this.visible(userId, id, 'manage');
    const { workspaceId } = found;
    // Asked twice: the first request has already queued it.
    if (isActiveWorkspaceJob(found.status)) return this.shape(found);
    const retryable =
      (found.status === 'PARTIAL' || found.status === 'FAILED') &&
      found.errorCode !== WORKSPACE_JOB_ATTEMPTS_EXHAUSTED &&
      this.registry.get(found.kind);
    if (!retryable) {
      throw conflict(
        'WORKSPACE_JOB_NOT_RETRYABLE',
        'This job cannot be retried',
      );
    }
    const now = new Date();
    try {
      await this.registry.activate(found, this.prisma, (db) =>
        db.workspaceJob.updateMany({
          where: { id, workspaceId, status: found.status },
          data: requeued(found, now),
        }),
      );
    } catch (error) {
      if (
        !(error instanceof Prisma.PrismaClientKnownRequestError) ||
        error.code !== 'P2002'
      ) {
        throw error;
      }
      // The subject got another active job since this one ended.
      const busy = await this.busySubject(
        workspaceId,
        found.subjectType && found.subjectId
          ? { type: found.subjectType, id: found.subjectId }
          : null,
      );
      if (!busy && !again) return this.retry(userId, id, true);
      throw conflict(
        'WORKSPACE_JOB_SUBJECT_BUSY',
        'Another job is already running for this item',
        busy?.id,
      );
    }
    this.cache.clearWorkspace(workspaceId);
    this.runner.wake();
    // Whoever won a concurrent request, the answer is the job as it is now.
    return this.get(userId, id);
  }

  /** Only the author confirms having seen the outcome of a finished job. */
  async acknowledge(userId: string, id: string): Promise<void> {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(userId);
    const mine = { id, workspaceId, actorUserId: userId };
    const updated = await this.prisma.workspaceJob.updateMany({
      where: { ...mine, acknowledgedAt: null, status: { notIn: ACTIVE } },
      data: { acknowledgedAt: new Date() },
    });
    if (updated.count) return;
    const row = await this.prisma.workspaceJob.findFirst({
      where: mine,
      select: { status: true },
    });
    if (!row) throw notFound('WORKSPACE_JOB_NOT_FOUND', 'Job not found');
    if (isActiveWorkspaceJob(row.status)) {
      throw conflict('WORKSPACE_JOB_NOT_FINISHED', 'This job is still running');
    }
  }

  /**
   * The author always sees their job. Cancel and retry need the right to
   * edit the subject, for the author as well. Only a job whose section is
   * not registered stays manageable by its author, so that it can be
   * cancelled and stop holding its subject.
   */
  private async visible(userId: string, id: string, action: 'view' | 'manage') {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(userId);
    const row = await this.prisma.workspaceJob.findFirst({
      where: { id, workspaceId },
      omit: VIEW,
    });
    const mine = row?.actorUserId === userId;
    // Polling by the author costs no section query: the buttons are a hint,
    // the action itself is checked below.
    if (row && mine && action === 'view') return { row, canManage: true };
    const section = row && this.registry.get(row.kind);
    const canManage = Boolean(
      row && (section ? await section.authorize(userId, row, 'manage') : mine),
    );
    if (row && canManage) return { row, canManage };
    const canView =
      row && (mine || (await section?.authorize(userId, row, 'view')));
    // The same answer for a missing and a forbidden job: no existence leak.
    if (!row || !canView) {
      throw notFound('WORKSPACE_JOB_NOT_FOUND', 'Job not found');
    }
    if (action === 'manage') {
      throw conflict(
        'WORKSPACE_JOB_FORBIDDEN',
        'You may not change this job',
        undefined,
        HttpStatus.FORBIDDEN,
      );
    }
    return { row, canManage };
  }

  private busySubject(
    workspaceId: string,
    subject: { type: string; id: string } | null | undefined,
    db: WorkspaceJobWriter = this.prisma,
  ) {
    return subject
      ? db.workspaceJob.findFirst({
          where: {
            workspaceId,
            subjectType: subject.type,
            subjectId: subject.id,
            status: { in: ACTIVE },
          },
          select: { id: true },
        })
      : null;
  }

  private identify(request: WorkspaceJobRequestIdentity) {
    const key = request.idempotencyKey?.trim() ?? '';
    if (!IDEMPOTENCY_KEY.test(key)) {
      throw badRequest(
        'WORKSPACE_JOB_IDEMPOTENCY_KEY_REQUIRED',
        'An Idempotency-Key header of 8 to 64 URL-safe characters is required',
      );
    }
    if (!this.registry.get(request.kind)) {
      throw badRequest(
        'WORKSPACE_JOB_KIND_UNSUPPORTED',
        'This job kind is not available',
      );
    }
    return {
      byKey: { workspaceId: request.workspaceId, idempotencyKey: key },
      payloadHash: createHash('sha256')
        .update(stableJson(request.fingerprint))
        .digest('hex'),
    };
  }

  /** A key belongs to one author, kind, body and subject. */
  private replay(
    row: Omit<WorkspaceJobRow, 'payload' | 'result'>,
    request: WorkspaceJobRequestIdentity,
    payloadHash: string,
  ): WorkspaceJobAdmission {
    const otherSubject =
      request.subject &&
      (row.subjectType !== request.subject.type ||
        row.subjectId !== request.subject.id);
    if (
      row.actorUserId !== request.actorUserId ||
      row.kind !== request.kind ||
      row.payloadHash !== payloadHash ||
      otherSubject
    ) {
      throw conflict(
        'WORKSPACE_JOB_IDEMPOTENCY_CONFLICT',
        'This idempotency key was already used for another request',
      );
    }
    return { job: this.shape(row), replayed: true };
  }

  private shape(row: WorkspaceJobView, canManage = true) {
    return toWorkspaceJob(row, {
      kindSupported: Boolean(this.registry.get(row.kind)),
      canManage,
    });
  }
}
