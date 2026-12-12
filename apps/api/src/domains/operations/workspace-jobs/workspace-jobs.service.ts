import { HttpStatus, Injectable } from '@nestjs/common';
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
  StructuredHttpException,
} from '../../../common/http/structured-http-error';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceJobRegistry } from './workspace-job-registry.service';
import {
  toWorkspaceJob,
  WORKSPACE_JOB_RETENTION_MS,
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
};

const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,64}$/;
const ACTIVE = ['QUEUED', 'RUNNING'];

/** Key-order independent JSON, so a re-serialized form hashes the same. */
export function stableJson(value: unknown): string {
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      // A Map or class instance would serialize as `{}` and make two
      // different requests look identical.
      throw new TypeError('A job fingerprint must be plain JSON data');
    }
    const record = value as Record<string, unknown>;
    const entries = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function conflict(code: string, message: string, jobId?: string) {
  return new StructuredHttpException(HttpStatus.CONFLICT, {
    code,
    message,
    ...(jobId ? { details: { jobId } } : {}),
  });
}

/**
 * Admission order for a section controller:
 * 1. `findReplay` before any write of its own: a repeated request returns the
 *    existing job, a reused key fails before a domain record is created;
 * 2. the section's own atomic writes;
 * 3. `admit`.
 */
@Injectable()
export class WorkspaceJobsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspace: WorkspaceService,
    private readonly registry: WorkspaceJobRegistry,
  ) {}

  async findReplay(
    request: WorkspaceJobRequestIdentity,
  ): Promise<WorkspaceJobAdmission | null> {
    const identity = this.identify(request);
    const row = await this.prisma.workspaceJob.findUnique({
      where: { workspaceId_idempotencyKey: identity.byKey },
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
    });
    if (existing) return this.replay(existing, input, payloadHash);
    try {
      const created = await this.prisma.workspaceJob.create({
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
      });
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
      });
      if (raced) return this.replay(raced, input, payloadHash);
      const busy = input.subject
        ? await this.prisma.workspaceJob.findFirst({
            where: {
              workspaceId: input.workspaceId,
              subjectType: input.subject.type,
              subjectId: input.subject.id,
              status: { in: ACTIVE },
            },
            select: { id: true },
          })
        : null;
      // The blocking job finished between the insert and this read.
      if (!busy && !retried) return this.admit(input, true);
      throw conflict(
        'WORKSPACE_JOB_SUBJECT_BUSY',
        'Another job is already running for this item',
        busy?.id,
      );
    }
  }

  async get(userId: string, id: string): Promise<WorkspaceJob> {
    const { row, canManage } = await this.visible(userId, id, 'view');
    return this.shape(row, canManage);
  }

  /** The author's unfinished jobs and finished ones they have not seen yet. */
  async listActive(userId: string): Promise<WorkspaceJobList> {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(userId);
    const rows = await this.prisma.workspaceJob.findMany({
      where: { workspaceId, actorUserId: userId, acknowledgedAt: null },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    return { items: rows.map((row) => this.shape(row)) };
  }

  async cancel(userId: string, id: string): Promise<WorkspaceJob> {
    const { row: found } = await this.visible(userId, id, 'manage');
    const { workspaceId } = found;
    const now = new Date();
    // A queued job has no executor to stop, so it ends at once. A running
    // one is only flagged; its executor stops before the next step.
    const ended = await this.prisma.workspaceJob.updateMany({
      where: { id, workspaceId, status: 'QUEUED' },
      data: {
        status: 'CANCELLED',
        cancelRequestedAt: now,
        finishedAt: now,
        expiresAt: new Date(now.getTime() + WORKSPACE_JOB_RETENTION_MS),
        nextAttemptAt: null,
        payload: Prisma.DbNull,
      },
    });
    if (!ended.count) {
      await this.prisma.workspaceJob.updateMany({
        where: { id, workspaceId, status: 'RUNNING', cancelRequestedAt: null },
        data: { cancelRequestedAt: now },
      });
    }
    const row = await this.prisma.workspaceJob.findFirst({
      where: { id, workspaceId },
    });
    if (!row?.cancelRequestedAt) {
      throw conflict(
        'WORKSPACE_JOB_NOT_CANCELLABLE',
        'This job has already finished',
      );
    }
    return this.shape(row);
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
    const exists = await this.prisma.workspaceJob.findFirst({
      where: mine,
      select: { id: true },
    });
    if (!exists) throw notFound('WORKSPACE_JOB_NOT_FOUND', 'Job not found');
  }

  /** The author always manages their job; others need section rights. */
  private async visible(userId: string, id: string, action: 'view' | 'manage') {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(userId);
    const row = await this.prisma.workspaceJob.findFirst({
      where: { id, workspaceId },
    });
    const section = row && this.registry.get(row.kind);
    const canManage = Boolean(
      row &&
      (row.actorUserId === userId ||
        (await section?.authorize(userId, row, 'manage'))),
    );
    const allowed =
      canManage ||
      (action === 'view' && (await section?.authorize(userId, row!, 'view')));
    // The same answer for a missing and a forbidden job: no existence leak.
    if (!row || !allowed) {
      throw notFound('WORKSPACE_JOB_NOT_FOUND', 'Job not found');
    }
    return { row, canManage };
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
    row: WorkspaceJobRow,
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

  private shape(row: WorkspaceJobRow, canManage = true) {
    return toWorkspaceJob(row, {
      kindSupported: Boolean(this.registry.get(row.kind)),
      canManage,
    });
  }
}
