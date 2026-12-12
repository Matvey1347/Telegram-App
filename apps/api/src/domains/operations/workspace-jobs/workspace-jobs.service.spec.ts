import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceJobRegistry } from './workspace-job-registry.service';
import { nextPollInMs } from './workspace-job.mapper';
import {
  WorkspaceJobsService,
  type WorkspaceJobAdmissionInput,
} from './workspace-jobs.service';

type Row = Record<string, unknown> & { id: string };
type Where = Record<string, unknown>;

/** In-memory stand-in that honours the filters and both unique indexes. */
function fakePrisma() {
  const rows: Row[] = [];
  let sequence = 0;
  const matches = (row: Row, where: Where) =>
    Object.entries(where).every(([field, expected]) => {
      const actual = row[field];
      if (
        expected &&
        typeof expected === 'object' &&
        !(expected instanceof Date)
      ) {
        const filter = expected as { in?: unknown[]; notIn?: unknown[] };
        if (filter.in) return filter.in.includes(actual);
        if (filter.notIn) return !filter.notIn.includes(actual);
      }
      return actual === expected;
    });
  const duplicate = () =>
    new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
      code: 'P2002',
      clientVersion: 'test',
    });
  const active = (row: Row) =>
    ['QUEUED', 'RUNNING'].includes(row.status as string);
  const workspaceJob = {
    findFirst: jest.fn(({ where }: { where: Where }) =>
      Promise.resolve(rows.find((row) => matches(row, where)) ?? null),
    ),
    create: jest.fn(({ data }: { data: Row }) => {
      const sameKey = rows.some(
        (row) =>
          row.workspaceId === data.workspaceId &&
          row.idempotencyKey === data.idempotencyKey,
      );
      const busySubject = rows.some(
        (row) =>
          active(row) &&
          data.subjectId !== null &&
          row.workspaceId === data.workspaceId &&
          row.subjectType === data.subjectType &&
          row.subjectId === data.subjectId,
      );
      if (sameKey || busySubject) return Promise.reject(duplicate());
      const row: Row = {
        status: 'QUEUED',
        progressCompleted: 0,
        failedCount: 0,
        failures: [],
        errorCode: null,
        nextAttemptAt: null,
        cancelRequestedAt: null,
        acknowledgedAt: null,
        startedAt: null,
        finishedAt: null,
        createdAt: new Date(),
        ...data,
        id: `job-${++sequence}`,
      };
      rows.push(row);
      return Promise.resolve(row);
    }),
  };
  return { rows, workspaceJob };
}

function setup() {
  const prisma = fakePrisma();
  const registry = new WorkspaceJobRegistry();
  const authorize = jest.fn().mockResolvedValue(false);
  registry.register({ kind: 'cross_promotion.schedule', authorize });
  const service = new WorkspaceJobsService(
    prisma as unknown as PrismaService,
    registry,
  );
  return { prisma, service };
}

const admission = (
  overrides: Partial<WorkspaceJobAdmissionInput> = {},
): WorkspaceJobAdmissionInput => ({
  workspaceId: 'w1',
  actorUserId: 'author',
  kind: 'cross_promotion.schedule',
  idempotencyKey: 'key-00000001',
  fingerprint: { title: 'Promo', channels: ['a', 'b'] },
  subject: { type: 'CROSS_PROMOTION_PLAN', id: 'plan-1', title: 'Promo' },
  total: 4,
  phase: 'VALIDATING',
  ...overrides,
});

describe('WorkspaceJobsService', () => {
  it('returns the same job when a form is resubmitted with its key', async () => {
    const { service, prisma } = setup();

    const first = await service.admit(admission());
    const second = await service.admit(
      admission({ fingerprint: { channels: ['a', 'b'], title: 'Promo' } }),
    );

    expect(first.replayed).toBe(false);
    expect(second).toMatchObject({ replayed: true, job: { id: first.job.id } });
    expect(prisma.rows).toHaveLength(1);
    expect(first.job).toMatchObject({
      status: 'QUEUED',
      progress: { phase: 'VALIDATING', completed: 0, total: 4, failed: 0 },
      subject: { id: 'plan-1', title: 'Promo' },
      canCancel: true,
      nextPollInMs: 2_000,
    });
  });

  it('rejects a reused key that carries another request body', async () => {
    const { service, prisma } = setup();
    await service.admit(admission());

    await expect(
      service.admit(admission({ fingerprint: { title: 'Other' } })),
    ).rejects.toMatchObject({
      response: { code: 'WORKSPACE_JOB_IDEMPOTENCY_CONFLICT' },
    });
    expect(prisma.rows).toHaveLength(1);
  });

  it('answers a second request for a busy subject with the running job', async () => {
    const { service } = setup();
    const first = await service.admit(admission());

    await expect(
      service.admit(admission({ idempotencyKey: 'key-00000002' })),
    ).rejects.toMatchObject({
      response: {
        code: 'WORKSPACE_JOB_SUBJECT_BUSY',
        details: { jobId: first.job.id },
      },
    });
  });

  it('refuses a missing key and an unregistered kind before any write', async () => {
    const { service, prisma } = setup();

    await expect(
      service.admit(admission({ idempotencyKey: undefined })),
    ).rejects.toMatchObject({
      response: { code: 'WORKSPACE_JOB_IDEMPOTENCY_KEY_REQUIRED' },
    });
    await expect(
      service.admit(admission({ kind: 'ad_sale.checkout' })),
    ).rejects.toMatchObject({
      response: { code: 'WORKSPACE_JOB_KIND_UNSUPPORTED' },
    });
    expect(prisma.workspaceJob.create).not.toHaveBeenCalled();
  });
});

describe('nextPollInMs', () => {
  const createdAt = new Date('2026-12-12T10:00:00Z');
  const at = (seconds: number) => createdAt.getTime() + seconds * 1_000;

  it('stops polling a finished job and slows down after two minutes', () => {
    const running = { status: 'RUNNING', createdAt, nextAttemptAt: null };
    expect(nextPollInMs({ ...running, status: 'PARTIAL' }, at(5))).toBeNull();
    expect(nextPollInMs(running, at(5))).toBe(2_000);
    expect(nextPollInMs(running, at(121))).toBe(5_000);
  });

  it('waits for the retry instant of a queued job, capped at one minute', () => {
    const queued = (seconds: number) => ({
      status: 'QUEUED',
      createdAt,
      nextAttemptAt: new Date(at(seconds)),
    });
    expect(nextPollInMs(queued(40), at(10))).toBe(30_000);
    expect(nextPollInMs(queued(900), at(10))).toBe(60_000);
  });
});
