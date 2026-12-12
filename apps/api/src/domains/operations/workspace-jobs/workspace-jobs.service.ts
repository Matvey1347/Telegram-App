import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma, type WorkspaceJob as WorkspaceJobRow } from '@prisma/client';
import type {
  WorkspaceJobAdmission,
  WorkspaceJobKind,
  WorkspaceJobPhase,
  WorkspaceJobSubject,
} from '@telegram-system/shared';
import { createHash } from 'node:crypto';
import {
  badRequest,
  StructuredHttpException,
} from '../../../common/http/structured-http-error';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceJobRegistry } from './workspace-job-registry.service';
import { toWorkspaceJob } from './workspace-job.mapper';

export type WorkspaceJobAdmissionInput = {
  workspaceId: string;
  actorUserId: string;
  kind: WorkspaceJobKind;
  /** The request's `Idempotency-Key` header. */
  idempotencyKey: string | undefined;
  /** Request body; the same key with another body is a conflict. */
  fingerprint: unknown;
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

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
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

@Injectable()
export class WorkspaceJobsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: WorkspaceJobRegistry,
  ) {}

  /** Called by a section controller after its own atomic writes succeeded. */
  async admit(
    input: WorkspaceJobAdmissionInput,
  ): Promise<WorkspaceJobAdmission> {
    const key = input.idempotencyKey?.trim() ?? '';
    if (!IDEMPOTENCY_KEY.test(key)) {
      throw badRequest(
        'WORKSPACE_JOB_IDEMPOTENCY_KEY_REQUIRED',
        'An Idempotency-Key header of 8 to 64 URL-safe characters is required',
      );
    }
    if (!this.registry.get(input.kind)) {
      throw badRequest(
        'WORKSPACE_JOB_KIND_UNSUPPORTED',
        'This job kind is not available',
      );
    }
    const payloadHash = createHash('sha256')
      .update(stableJson(input.fingerprint))
      .digest('hex');
    const byKey = { workspaceId: input.workspaceId, idempotencyKey: key };
    const replay = (row: WorkspaceJobRow): WorkspaceJobAdmission => {
      if (row.kind !== input.kind || row.payloadHash !== payloadHash) {
        throw conflict(
          'WORKSPACE_JOB_IDEMPOTENCY_CONFLICT',
          'This idempotency key was already used for another request',
        );
      }
      return { job: toWorkspaceJob(row, true), replayed: true };
    };
    const existing = await this.prisma.workspaceJob.findFirst({ where: byKey });
    if (existing) return replay(existing);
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
      return { job: toWorkspaceJob(created, true), replayed: false };
    } catch (error) {
      if (
        !(error instanceof Prisma.PrismaClientKnownRequestError) ||
        error.code !== 'P2002'
      ) {
        throw error;
      }
      // Either a concurrent request with the same key won the insert, or the
      // subject already has an active job.
      const raced = await this.prisma.workspaceJob.findFirst({ where: byKey });
      if (raced) return replay(raced);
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
      throw conflict(
        'WORKSPACE_JOB_SUBJECT_BUSY',
        'Another job is already running for this item',
        busy?.id,
      );
    }
  }
}
