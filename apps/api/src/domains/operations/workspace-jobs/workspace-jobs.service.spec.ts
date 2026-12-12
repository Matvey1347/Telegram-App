import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { WorkspaceJobRegistry } from './workspace-job-registry.service';
import { nextPollInMs, toWorkspaceJob } from './workspace-job.mapper';
import {
  stableJson,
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
    findUnique: jest.fn(
      ({ where }: { where: { workspaceId_idempotencyKey: Where } }) =>
        Promise.resolve(
          rows.find((row) => matches(row, where.workspaceId_idempotencyKey)) ??
            null,
        ),
    ),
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
  registry.register({ kind: 'ad_sale.checkout', authorize });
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
      service.admit(admission({ kind: 'ad_sale.edit' })),
    ).rejects.toMatchObject({
      response: { code: 'WORKSPACE_JOB_KIND_UNSUPPORTED' },
    });
    expect(prisma.workspaceJob.create).not.toHaveBeenCalled();
  });

  it('ties a key to its author, kind and subject', async () => {
    const { service, prisma } = setup();
    await service.admit(admission());
    const otherRequests: Partial<WorkspaceJobAdmissionInput>[] = [
      { actorUserId: 'colleague' },
      { kind: 'ad_sale.checkout' },
      { subject: { type: 'CROSS_PROMOTION_PLAN', id: 'plan-2', title: 'B' } },
    ];

    for (const other of otherRequests) {
      await expect(service.admit(admission(other))).rejects.toMatchObject({
        response: { code: 'WORKSPACE_JOB_IDEMPOTENCY_CONFLICT' },
      });
    }
    expect(prisma.rows).toHaveLength(1);
  });

  it('lets a section detect a repeat or a reused key before its own writes', async () => {
    const { service, prisma } = setup();
    // A create route does not know its subject before its own write.
    const request = { ...admission(), subject: undefined };

    await expect(service.findReplay(request)).resolves.toBeNull();
    const { job } = await service.admit(admission());

    await expect(service.findReplay(request)).resolves.toMatchObject({
      replayed: true,
      job: { id: job.id },
    });
    await expect(
      service.findReplay({ ...request, fingerprint: { title: 'Other' } }),
    ).rejects.toMatchObject({
      response: { code: 'WORKSPACE_JOB_IDEMPOTENCY_CONFLICT' },
    });
    expect(prisma.workspaceJob.create).toHaveBeenCalledTimes(1);
  });

  it('replays the winner when two identical requests race', async () => {
    const { service, prisma } = setup();
    const winner = await service.admit(admission());
    // The loser's first lookup ran before the winner's insert.
    prisma.workspaceJob.findUnique.mockResolvedValueOnce(null);

    const loser = await service.admit(admission());

    expect(loser).toMatchObject({ replayed: true, job: { id: winner.job.id } });
    expect(prisma.rows).toHaveLength(1);
  });

  it('keeps the same key independent across workspaces', async () => {
    const { service, prisma } = setup();

    const first = await service.admit(admission());
    const second = await service.admit(admission({ workspaceId: 'w2' }));

    expect(second.replayed).toBe(false);
    expect(second.job.id).not.toBe(first.job.id);
    expect(prisma.rows.map((row) => row.workspaceId)).toEqual(['w1', 'w2']);
  });

  it('blocks a subject only while its job is active', async () => {
    const { service, prisma } = setup();
    await service.admit(admission());
    prisma.rows[0].status = 'SUCCEEDED';

    const next = await service.admit(
      admission({ idempotencyKey: 'key-00000002' }),
    );
    const withoutSubject = [
      await service.admit(
        admission({ idempotencyKey: 'key-00000003', subject: null }),
      ),
      await service.admit(
        admission({ idempotencyKey: 'key-00000004', subject: null }),
      ),
    ];

    expect(next.replayed).toBe(false);
    expect(withoutSubject.map((item) => item.replayed)).toEqual([false, false]);
    expect(prisma.rows).toHaveLength(4);
  });

  it('retries the insert when the blocking job finished meanwhile', async () => {
    const { service, prisma } = setup();
    await service.admit(admission());
    prisma.workspaceJob.findFirst.mockImplementationOnce(() => {
      prisma.rows[0].status = 'SUCCEEDED';
      return Promise.resolve(null);
    });

    const next = await service.admit(
      admission({ idempotencyKey: 'key-00000002' }),
    );

    expect(next.replayed).toBe(false);
    expect(prisma.workspaceJob.create).toHaveBeenCalledTimes(3);
  });
});

describe('nextPollInMs', () => {
  const createdAt = new Date('2026-12-12T10:00:00Z');
  const at = (seconds: number) => createdAt.getTime() + seconds * 1_000;

  it('stops polling a finished job and slows down after two minutes', () => {
    const running = {
      status: 'RUNNING',
      createdAt,
      startedAt: null,
      nextAttemptAt: null,
    };
    expect(nextPollInMs({ ...running, status: 'PARTIAL' }, at(5))).toBeNull();
    expect(nextPollInMs(running, at(5))).toBe(2_000);
    expect(nextPollInMs(running, at(121))).toBe(5_000);
    // A retried job polls fast again from its new start.
    expect(
      nextPollInMs({ ...running, startedAt: new Date(at(120)) }, at(121)),
    ).toBe(2_000);
  });

  it('waits for the retry instant of a queued job, capped at one minute', () => {
    const queued = (seconds: number) => ({
      status: 'QUEUED',
      createdAt,
      startedAt: null,
      nextAttemptAt: new Date(at(seconds)),
    });
    expect(nextPollInMs(queued(40), at(10))).toBe(30_000);
    expect(nextPollInMs(queued(900), at(10))).toBe(60_000);
  });
});

describe('toWorkspaceJob', () => {
  const row = async (changes: Record<string, unknown>) => {
    const { service, prisma } = setup();
    await service.admit(admission());
    Object.assign(prisma.rows[0], changes);
    return prisma.rows[0] as unknown as Parameters<typeof toWorkspaceJob>[0];
  };
  const manager = { kindSupported: true, canManage: true };

  it('offers cancel and retry only to a viewer who may manage the subject', async () => {
    const running = await row({ status: 'RUNNING' });
    expect(toWorkspaceJob(running, manager).canCancel).toBe(true);
    expect(
      toWorkspaceJob(running, { ...manager, canManage: false }).canCancel,
    ).toBe(false);
    expect(
      toWorkspaceJob({ ...running, cancelRequestedAt: new Date() }, manager)
        .canCancel,
    ).toBe(false);

    const partial = { ...running, status: 'PARTIAL' };
    expect(toWorkspaceJob(partial, manager).canRetry).toBe(true);
    expect(
      toWorkspaceJob(partial, { ...manager, kindSupported: false }).canRetry,
    ).toBe(false);
    expect(
      toWorkspaceJob(partial, { ...manager, canManage: false }).canRetry,
    ).toBe(false);
    expect(toWorkspaceJob(running, manager).canRetry).toBe(false);
  });

  it('reports failures that did not fit into the stored list', async () => {
    const failure = { stepKey: 'p:c', channel: null, retryable: true };
    const partial = await row({
      status: 'PARTIAL',
      failedCount: 3,
      failures: [failure],
    });

    expect(toWorkspaceJob(partial, manager)).toMatchObject({
      failuresTruncated: true,
      progress: { failed: 3 },
    });
  });
});

describe('stableJson', () => {
  it('ignores key order but not values, dates included', () => {
    expect(stableJson({ a: 1, b: [2, { d: 4, c: 3 }] })).toBe(
      stableJson({ b: [2, { c: 3, d: 4 }], a: 1 }),
    );
    expect(stableJson({ at: new Date('2026-12-12T10:00:00Z') })).not.toBe(
      stableJson({ at: new Date('2026-12-13T10:00:00Z') }),
    );
    expect(() => stableJson({ items: new Map() })).toThrow(TypeError);
  });
});
