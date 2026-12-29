import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ResponseCacheService } from '../../../common/response-cache.service';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  ALL_CACHED,
  cachedReads,
  STALE_FOR_WORKSPACE,
} from './__fixtures__/cached-reads';
import { WorkspaceJobRegistry } from './workspace-job-registry.service';
import type { WorkspaceJobRunner } from './workspace-job-runner.service';
import { nextPollInMs, toWorkspaceJob } from './workspace-job.mapper';
import { stableJson } from './workspace-job-fingerprint';
import {
  WorkspaceJobsService,
  type WorkspaceJobAdmissionInput,
} from './workspace-jobs.service';

type Row = Record<string, unknown> & { id: string };
type Where = Record<string, unknown>;
type Omitted = Record<string, boolean>;
type Order = Record<string, 'asc' | 'desc' | { sort: string; nulls?: string }>;

/** In-memory stand-in that honours the filters and both unique indexes. */
function fakePrisma() {
  const rows: Row[] = [];
  let sequence = 0;
  const matches = (row: Row, where: Where): boolean =>
    Object.entries(where).every(([field, expected]) => {
      if (field === 'OR') {
        return (expected as Where[]).some((branch) => matches(row, branch));
      }
      const actual = row[field];
      if (
        expected &&
        typeof expected === 'object' &&
        !(expected instanceof Date)
      ) {
        const filter = expected as {
          in?: unknown[];
          notIn?: unknown[];
          lt?: Date;
        };
        if (filter.in) return filter.in.includes(actual);
        if (filter.notIn) return !filter.notIn.includes(actual);
        // As in SQL, a missing value is not less than anything.
        if (filter.lt) return actual instanceof Date && actual < filter.lt;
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
  /** Like Prisma `omit`: the caller never receives the omitted columns. */
  const read = (row: Row | undefined, omit: Omitted = {}) =>
    row
      ? (Object.fromEntries(
          Object.entries(row).filter(([field]) => !omit[field]),
        ) as Row)
      : null;
  const compare = (left: Row, right: Row, orderBy: Order[]) => {
    for (const rule of orderBy) {
      const [field, spec] = Object.entries(rule)[0];
      const { sort, nulls } =
        typeof spec === 'string' ? { sort: spec, nulls: 'last' } : spec;
      const [a, b] = [left[field], right[field]] as (Date | null)[];
      if (a === null || b === null) {
        if (a === b) continue;
        return (a === null) === (nulls === 'first') ? -1 : 1;
      }
      const difference = a.getTime() - b.getTime();
      if (difference) return sort === 'asc' ? difference : -difference;
    }
    return 0;
  };
  const workspaceJob = {
    findUnique: jest.fn(
      (args: {
        where: { workspaceId_idempotencyKey: Where };
        omit?: Omitted;
      }) =>
        Promise.resolve(
          read(
            rows.find((row) =>
              matches(row, args.where.workspaceId_idempotencyKey),
            ),
            args.omit,
          ),
        ),
    ),
    findFirst: jest.fn((args: { where: Where; omit?: Omitted }) =>
      Promise.resolve(
        read(
          rows.find((row) => matches(row, args.where)),
          args.omit,
        ),
      ),
    ),
    findMany: jest.fn(
      (args: {
        where: Where;
        orderBy?: Order[];
        take?: number;
        omit?: Omitted;
      }) =>
        Promise.resolve(
          rows
            .filter((row) => matches(row, args.where))
            .sort((a, b) => compare(a, b, args.orderBy ?? []))
            .slice(0, args.take)
            .map((row) => read(row, args.omit)),
        ),
    ),
    updateMany: jest.fn(({ where, data }: { where: Where; data: Row }) => {
      const hit = rows.filter((row) => matches(row, where));
      // The partial unique index: one active job per subject.
      const busySubject = hit.some((row) =>
        rows.some(
          (other) =>
            other !== row &&
            active(other) &&
            active({ ...row, ...data }) &&
            row.subjectId !== null &&
            other.workspaceId === row.workspaceId &&
            other.subjectType === row.subjectType &&
            other.subjectId === row.subjectId,
        ),
      );
      if (busySubject) return Promise.reject(duplicate());
      hit.forEach((row) => Object.assign(row, data));
      return Promise.resolve({ count: hit.length });
    }),
    create: jest.fn(({ data, omit }: { data: Row; omit?: Omitted }) => {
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
        attemptCount: 0,
        deadlineAt: null,
        expiresAt: null,
        nextAttemptAt: null,
        cancelRequestedAt: null,
        acknowledgedAt: null,
        startedAt: null,
        finishedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        ...data,
        id: `job-${++sequence}`,
      };
      rows.push(row);
      return Promise.resolve(read(row, omit));
    }),
  };
  return { rows, workspaceJob };
}

function setup() {
  const prisma = fakePrisma();
  const workspace = {
    resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('w1'),
  };
  const registry = new WorkspaceJobRegistry();
  // By default only the author may edit the subject.
  const authorize = jest.fn<Promise<boolean>, [string, unknown, string]>(
    (userId) => Promise.resolve(userId === 'author'),
  );
  const run = jest.fn().mockResolvedValue({ status: 'SUCCEEDED' });
  registry.register({ kind: 'cross_promotion.schedule', authorize, run });
  const stepResults = jest.fn();
  registry.register({
    kind: 'ad_sale.checkout',
    authorize,
    run,
    result: stepResults,
  });
  const runner = { wake: jest.fn(), notifyCancel: jest.fn() };
  const cache = new ResponseCacheService();
  const service = new WorkspaceJobsService(
    prisma as unknown as PrismaService,
    workspace as unknown as WorkspaceService,
    registry,
    runner as unknown as WorkspaceJobRunner,
    cache,
  );
  return {
    prisma,
    workspace,
    authorize,
    service,
    runner,
    cache,
    registry,
    stepResults,
  };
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
    const { service, prisma, runner } = setup();

    const first = await service.admit(admission());
    const second = await service.admit(
      admission({ fingerprint: { channels: ['a', 'b'], title: 'Promo' } }),
    );

    expect(first.replayed).toBe(false);
    expect(second).toMatchObject({ replayed: true, job: { id: first.job.id } });
    expect(prisma.rows).toHaveLength(1);
    // Only a new job wakes the executor.
    expect(runner.wake).toHaveBeenCalledTimes(1);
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
    const { service, runner } = setup();
    const first = await service.admit(admission());
    runner.wake.mockClear();

    await expect(
      service.admit(admission({ idempotencyKey: 'key-00000002' })),
    ).rejects.toMatchObject({
      response: {
        code: 'WORKSPACE_JOB_SUBJECT_BUSY',
        details: { jobId: first.job.id },
      },
    });
    expect(runner.wake).toHaveBeenCalledTimes(1);
  });

  it('refuses a change of an item only while its job is unfinished', async () => {
    const { service, prisma, workspace } = setup();
    const { job } = await service.admit(admission());
    const plan = { type: 'CROSS_PROMOTION_PLAN', id: 'plan-1' } as const;

    await expect(
      service.assertSubjectIdle('editor', plan),
    ).rejects.toMatchObject({
      response: {
        code: 'WORKSPACE_JOB_SUBJECT_BUSY',
        details: { jobId: job.id },
      },
    });
    await expect(
      service.assertSubjectIdle('editor', { ...plan, id: 'plan-2' }),
    ).resolves.toBeUndefined();
    await expect(
      service.assertSubjectIdle('editor', {
        type: 'TELEGRAM_AD_SALE',
        id: 'plan-1',
      }),
    ).resolves.toBeUndefined();
    // The same id in another workspace is another item.
    workspace.resolveWorkspaceIdForUser.mockResolvedValueOnce('w2');
    await expect(
      service.assertSubjectIdle('stranger', plan),
    ).resolves.toBeUndefined();

    prisma.rows[0].status = 'PARTIAL';
    await expect(
      service.assertSubjectIdle('editor', plan),
    ).resolves.toBeUndefined();
  });

  // Under a row lock the caller holds, only a statement of the caller's own
  // transaction may look: another connection could wait for the pool.
  it('looks for the job of an item through the transaction of the caller', async () => {
    const { service } = setup();
    const plan = { type: 'CROSS_PROMOTION_PLAN', id: 'plan-1' } as const;
    const findFirst = jest.fn().mockResolvedValue({ id: 'job-in-tx' });
    const tx = { workspaceJob: { findFirst } } as never;

    await expect(
      service.assertSubjectIdleIn(tx, 'w1', plan),
    ).rejects.toMatchObject({
      response: {
        code: 'WORKSPACE_JOB_SUBJECT_BUSY',
        details: { jobId: 'job-in-tx' },
      },
    });
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: 'w1',
          subjectId: 'plan-1',
        }) as unknown,
      }),
    );
    findFirst.mockResolvedValue(null);
    await expect(
      service.assertSubjectIdleIn(tx, 'w1', plan),
    ).resolves.toBeUndefined();
  });

  describe('a kind whose item is also changed outside a job', () => {
    /** The section's transaction: it ends, and only then the job is seen. */
    function exclusiveSetup() {
      const context = setup();
      const order: string[] = [];
      context.runner.wake.mockImplementation(() => order.push('wake'));
      const exclusive = jest.fn(
        async (_item: unknown, write: (db: unknown) => Promise<unknown>) => {
          const written = await write(context.prisma);
          order.push('commit');
          return written;
        },
      );
      context.registry.get('cross_promotion.schedule')!.exclusive =
        exclusive as never;
      return { ...context, exclusive, order };
    }
    const held = new ConflictException('held by a request');

    it('makes a job active inside the exclusion of its section and wakes the runner after it', async () => {
      const { service, prisma, exclusive, order } = exclusiveSetup();

      const { job } = await service.admit(admission());

      expect(exclusive).toHaveBeenCalledWith(
        { workspaceId: 'w1', subjectId: 'plan-1' },
        expect.any(Function),
      );
      expect(order).toEqual(['commit', 'wake']);
      expect(prisma.rows).toHaveLength(1);

      // A retry makes the job active again: the same exclusion.
      prisma.rows[0].status = 'FAILED';
      order.length = 0;
      await service.retry('author', job.id);
      expect(exclusive).toHaveBeenCalledTimes(2);
      expect(order).toEqual(['commit', 'wake']);
      expect(prisma.rows[0].status).toBe('QUEUED');
    });

    it('admits and retries nothing when the section refuses', async () => {
      const { service, prisma, exclusive, runner } = exclusiveSetup();
      const { job } = await service.admit(admission());
      prisma.rows[0].status = 'PARTIAL';
      runner.wake.mockClear();
      exclusive.mockRejectedValue(held);

      await expect(service.retry('author', job.id)).rejects.toBe(held);
      await expect(
        service.admit(admission({ idempotencyKey: 'key-00000002' })),
      ).rejects.toBe(held);

      expect(prisma.rows).toHaveLength(1);
      expect(prisma.rows[0].status).toBe('PARTIAL');
      expect(runner.wake).not.toHaveBeenCalled();
    });

    it('runs the item write of an admission before the job row, in the same exclusion', async () => {
      const { service, prisma, order } = exclusiveSetup();
      const prepare = jest.fn(() => {
        order.push('prepare');
        return Promise.resolve();
      });

      await service.admit({ ...admission(), prepare });

      expect(prepare).toHaveBeenCalledTimes(1);
      expect(order[0]).toBe('prepare');
      expect(prisma.rows).toHaveLength(1);
    });

    it('creates no job when the item write of an admission fails', async () => {
      const { service, prisma } = exclusiveSetup();

      await expect(
        service.admit({
          ...admission(),
          prepare: () => Promise.reject(new Error('plan taken')),
        }),
      ).rejects.toThrow('plan taken');

      expect(prisma.rows).toHaveLength(0);
    });

    it('asks no section about a job that has no item', async () => {
      const { service, exclusive } = exclusiveSetup();

      await service.admit(admission({ subject: null }));

      expect(exclusive).not.toHaveBeenCalled();
    });

    // A duplicate key or a busy item is told from the error of the write.
    it('still names the job that holds the item when the write is refused as a duplicate', async () => {
      const { service, prisma } = exclusiveSetup();
      const first = await service.admit(admission());

      await expect(
        service.admit(admission({ idempotencyKey: 'key-00000002' })),
      ).rejects.toMatchObject({
        response: {
          code: 'WORKSPACE_JOB_SUBJECT_BUSY',
          details: { jobId: first.job.id },
        },
      });
      expect(prisma.rows).toHaveLength(1);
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

  it('hides a job from another workspace and from members without section access', async () => {
    const { service, workspace } = setup();
    const { job } = await service.admit(admission());

    workspace.resolveWorkspaceIdForUser.mockResolvedValueOnce('w2');
    await expect(service.get('author', job.id)).rejects.toMatchObject({
      response: { code: 'WORKSPACE_JOB_NOT_FOUND' },
    });
    await expect(service.get('colleague', job.id)).rejects.toMatchObject({
      response: { code: 'WORKSPACE_JOB_NOT_FOUND' },
    });
    await expect(service.cancel('colleague', job.id)).rejects.toMatchObject({
      response: { code: 'WORKSPACE_JOB_NOT_FOUND' },
    });
  });

  it('shows a job to a section member and offers cancel only with edit rights', async () => {
    const { service, authorize, prisma } = setup();
    const { job } = await service.admit(admission());
    const rights = (granted: string[]) =>
      authorize.mockImplementation(
        (_user: string, _job: unknown, action: string) =>
          Promise.resolve(granted.includes(action)),
      );

    rights(['view']);
    await expect(service.get('viewer', job.id)).resolves.toMatchObject({
      id: job.id,
      canCancel: false,
    });
    // The viewer already knows the job exists, so the refusal is honest.
    await expect(service.cancel('viewer', job.id)).rejects.toMatchObject({
      status: 403,
      response: { code: 'WORKSPACE_JOB_FORBIDDEN' },
    });
    prisma.rows[0].status = 'PARTIAL';
    await expect(service.get('viewer', job.id)).resolves.toMatchObject({
      canRetry: false,
    });
    prisma.rows[0].status = 'QUEUED';

    rights(['view', 'manage']);
    await expect(service.get('editor', job.id)).resolves.toMatchObject({
      canCancel: true,
    });
    expect(authorize).toHaveBeenLastCalledWith(
      'editor',
      expect.objectContaining({ subjectId: 'plan-1' }),
      'manage',
    );
    await expect(service.cancel('editor', job.id)).resolves.toMatchObject({
      status: 'CANCELLED',
    });
  });

  it('ends a queued job at once and only flags a running one', async () => {
    const { service, prisma, runner } = setup();
    const queued = await service.admit(admission({ payload: { drafts: 1 } }));
    const running = await service.admit(
      admission({
        idempotencyKey: 'key-00000002',
        subject: { type: 'CROSS_PROMOTION_PLAN', id: 'plan-2', title: 'B' },
      }),
    );
    Object.assign(prisma.rows[1], {
      status: 'RUNNING',
      leaseToken: 'lease-1',
      leaseUntil: new Date(Date.now() + 60_000),
    });

    const cancelled = await service.cancel('author', queued.job.id);
    const flagged = await service.cancel('author', running.job.id);
    expect(runner.notifyCancel).toHaveBeenCalledWith(running.job.id);

    expect(cancelled).toMatchObject({
      status: 'CANCELLED',
      nextPollInMs: null,
    });
    expect(prisma.rows[0].payload).toBe(Prisma.DbNull);
    expect(prisma.rows[0].expiresAt).toBeInstanceOf(Date);
    expect(flagged).toMatchObject({
      status: 'RUNNING',
      cancelRequested: true,
      canCancel: false,
    });

    // Asking again changes nothing while the executor has not stopped yet.
    const flaggedAt = prisma.rows[1].cancelRequestedAt;
    await expect(
      service.cancel('author', running.job.id),
    ).resolves.toMatchObject({ status: 'RUNNING', cancelRequested: true });
    expect(prisma.rows[1].cancelRequestedAt).toBe(flaggedAt);

    // The executor finished the flagged job anyway: the flag stays set.
    prisma.rows[1].status = 'SUCCEEDED';
    await expect(
      service.cancel('author', running.job.id),
    ).rejects.toMatchObject({
      response: { code: 'WORKSPACE_JOB_NOT_CANCELLABLE' },
    });
  });

  it('keeps what is known of the steps when a job without executor is cancelled', async () => {
    const { service, prisma, stepResults } = setup();
    stepResults.mockResolvedValue({ p1: { post: 'DONE' } });
    const payload = { drafts: { p1: {} } };
    const { job } = await service.admit(
      admission({
        kind: 'ad_sale.checkout',
        subject: { type: 'TELEGRAM_AD_SALE', id: 'sale-1', title: 'Ad' },
        payload,
      }),
    );
    // Only a finished job has a result.
    prisma.rows[0].result = 'of an earlier attempt';
    prisma.workspaceJob.findFirst.mockResolvedValueOnce(null);
    await expect(service.result('w1', job.id)).resolves.toBeNull();
    expect(prisma.workspaceJob.findFirst).toHaveBeenLastCalledWith({
      where: {
        id: job.id,
        workspaceId: 'w1',
        status: { notIn: ['QUEUED', 'RUNNING'] },
      },
      select: { result: true },
    });

    await service.cancel('author', job.id);

    expect(stepResults).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: 'w1',
        subjectId: 'sale-1',
        payload,
      }),
      null,
    );
    expect(prisma.rows[0]).toMatchObject({
      status: 'CANCELLED',
      payload: Prisma.DbNull,
      result: { p1: { post: 'DONE' } },
    });
  });

  it('ends a running job at once when its executor is gone', async () => {
    const { service, prisma, runner } = setup();
    const { job } = await service.admit(admission({ payload: { drafts: 1 } }));
    Object.assign(prisma.rows[0], {
      status: 'RUNNING',
      leaseToken: 'lease-1',
      leaseUntil: new Date(Date.now() - 1_000),
    });

    await expect(service.cancel('author', job.id)).resolves.toMatchObject({
      status: 'CANCELLED',
      nextPollInMs: null,
    });

    expect(prisma.rows[0]).toMatchObject({
      leaseToken: null,
      leaseUntil: null,
      payload: Prisma.DbNull,
    });
    expect(prisma.rows[0].finishedAt).toBeInstanceOf(Date);
    // A process that lost its lease but still lives stops its session.
    expect(runner.notifyCancel).toHaveBeenCalledWith(job.id);
    // The item is free for the next job.
    await expect(
      service.admit(admission({ idempotencyKey: 'key-00000002' })),
    ).resolves.toMatchObject({ replayed: false });
  });

  it('only flags a running job whose executor renewed the lease meanwhile', async () => {
    const { service, prisma, runner } = setup();
    const { job } = await service.admit(admission());
    Object.assign(prisma.rows[0], {
      status: 'RUNNING',
      leaseToken: 'lease-1',
      leaseUntil: new Date(Date.now() - 1_000),
    });
    const update = prisma.workspaceJob.updateMany.getMockImplementation()!;
    prisma.workspaceJob.updateMany.mockImplementationOnce((args) => {
      prisma.rows[0].leaseUntil = new Date(Date.now() + 60_000);
      return update(args);
    });

    await expect(service.cancel('author', job.id)).resolves.toMatchObject({
      status: 'RUNNING',
      cancelRequested: true,
    });
    expect(runner.notifyCancel).toHaveBeenCalledWith(job.id);
  });

  it('only flags a running job that carries no lease date', async () => {
    const { service, prisma } = setup();
    const { job } = await service.admit(admission());
    Object.assign(prisma.rows[0], { status: 'RUNNING', leaseUntil: null });

    await expect(service.cancel('author', job.id)).resolves.toMatchObject({
      status: 'RUNNING',
      cancelRequested: true,
    });
  });

  it('frees the item of a flagged job whose kind this build cannot run', async () => {
    const { service, prisma } = setup();
    const { job } = await service.admit(admission());
    Object.assign(prisma.rows[0], {
      kind: 'retired.kind',
      status: 'RUNNING',
      leaseToken: 'lease-1',
      leaseUntil: new Date(Date.now() + 60_000),
    });

    // Its process may still be alive: only the flag for now.
    await expect(service.cancel('author', job.id)).resolves.toMatchObject({
      status: 'RUNNING',
      cancelRequested: true,
    });
    const flaggedAt = prisma.rows[0].cancelRequestedAt;
    prisma.workspaceJob.updateMany.mockClear();
    await expect(service.get('author', job.id)).resolves.toMatchObject({
      status: 'RUNNING',
    });
    // Polling before the lease runs out costs no extra query.
    expect(prisma.workspaceJob.updateMany).not.toHaveBeenCalled();

    // The lease ran out and no executor of this build will pick the job up:
    // the author's next look at it ends it. Nobody else can.
    prisma.rows[0].leaseUntil = new Date(Date.now() - 1_000);
    await expect(service.get('colleague', job.id)).rejects.toMatchObject({
      response: { code: 'WORKSPACE_JOB_NOT_FOUND' },
    });
    expect(prisma.rows[0].status).toBe('RUNNING');
    await expect(service.get('author', job.id)).resolves.toMatchObject({
      status: 'CANCELLED',
      cancelRequested: true,
    });
    // The time of the request, not of the read that ended the job.
    expect(prisma.rows[0].cancelRequestedAt).toBe(flaggedAt);
    await expect(
      service.admit(admission({ idempotencyKey: 'key-00000002' })),
    ).resolves.toMatchObject({ replayed: false });
  });

  it('keeps a job it cannot run until someone asks to cancel it', async () => {
    const { service, prisma } = setup();
    const { job } = await service.admit(admission());
    // A newer build may still pick it up after a roll forward.
    Object.assign(prisma.rows[0], {
      kind: 'retired.kind',
      status: 'RUNNING',
      leaseToken: 'lease-1',
      leaseUntil: new Date(Date.now() - 1_000),
    });

    await expect(service.get('author', job.id)).resolves.toMatchObject({
      status: 'RUNNING',
      cancelRequested: false,
    });
  });

  it('leaves a flagged job of a known kind to its executor', async () => {
    const { service, prisma } = setup();
    const { job } = await service.admit(admission());
    Object.assign(prisma.rows[0], {
      status: 'RUNNING',
      cancelRequestedAt: new Date(),
      leaseToken: 'lease-1',
      leaseUntil: new Date(Date.now() - 1_000),
    });
    prisma.workspaceJob.updateMany.mockClear();

    await expect(service.get('author', job.id)).resolves.toMatchObject({
      status: 'RUNNING',
      cancelRequested: true,
    });
    expect(prisma.workspaceJob.updateMany).not.toHaveBeenCalled();
  });

  it('asks the section before the author cancels, but not while they watch', async () => {
    const { service, authorize, prisma } = setup();
    const { job } = await service.admit(admission());
    authorize.mockResolvedValue(false);

    await expect(service.get('author', job.id)).resolves.toMatchObject({
      id: job.id,
    });
    expect(authorize).not.toHaveBeenCalled();
    await expect(service.cancel('author', job.id)).rejects.toMatchObject({
      status: 403,
      response: { code: 'WORKSPACE_JOB_FORBIDDEN' },
    });
    expect(prisma.rows[0].status).toBe('QUEUED');
  });

  it('leaves a job of a retired kind to its author only, without retry', async () => {
    const { service, authorize, prisma } = setup();
    const { job } = await service.admit(admission());
    Object.assign(prisma.rows[0], { kind: 'retired.kind', status: 'PARTIAL' });
    authorize.mockResolvedValue(true);

    await expect(service.get('author', job.id)).resolves.toMatchObject({
      canRetry: false,
    });
    await expect(service.get('colleague', job.id)).rejects.toMatchObject({
      response: { code: 'WORKSPACE_JOB_NOT_FOUND' },
    });

    // Still cancellable, or it would hold its subject forever.
    prisma.rows[0].status = 'QUEUED';
    await expect(service.cancel('author', job.id)).resolves.toMatchObject({
      status: 'CANCELLED',
    });
  });

  it('never loads the payload when a job is read', async () => {
    const { service, prisma } = setup();
    const { job } = await service.admit(
      admission({ payload: { text: 'x'.repeat(1_000) } }),
    );
    const { findFirst, findMany, findUnique } = prisma.workspaceJob;
    const lastRead = async (mock: jest.Mock) =>
      (await mock.mock.results.at(-1)?.value) as unknown;

    await service.get('author', job.id);
    await service.listActive('author');
    await service.findReplay(admission());

    expect(prisma.rows[0].payload).toBeDefined();
    expect(await lastRead(findFirst)).not.toHaveProperty('payload');
    const listed = (await lastRead(findMany)) as object[];
    expect(listed).toHaveLength(1);
    expect(listed[0]).not.toHaveProperty('payload');
    expect(await lastRead(findUnique)).not.toHaveProperty('payload');
  });

  it('lists unfinished jobs first, so unseen results never hide them', async () => {
    const { service, prisma } = setup();
    const start = Date.parse('2026-12-12T10:00:00Z');
    for (let index = 0; index < 22; index += 1) {
      await service.admit(
        admission({
          idempotencyKey: `key-list-${String(index).padStart(3, '0')}`,
          subject: {
            type: 'CROSS_PROMOTION_PLAN',
            id: `plan-${index}`,
            title: 'Promo',
          },
        }),
      );
      // The oldest job is still running; every later one has finished.
      Object.assign(prisma.rows[index], {
        createdAt: new Date(start + index * 1_000),
        ...(index
          ? { status: 'SUCCEEDED', finishedAt: new Date(start + index * 2_000) }
          : { status: 'RUNNING' }),
      });
    }

    const { items } = await service.listActive('author', 'active');

    expect(items).toHaveLength(20);
    expect(items[0]).toMatchObject({
      id: prisma.rows[0].id,
      status: 'RUNNING',
    });
    expect(items[1].id).toBe(prisma.rows[21].id);
    await expect(service.listActive('author', 'all')).rejects.toMatchObject({
      response: { code: 'WORKSPACE_JOB_SCOPE_UNSUPPORTED' },
    });
  });

  it('makes every member read the workspace again when a job takes or frees an item', async () => {
    const { service, cache } = setup();
    const { read } = await cachedReads(cache);

    // Admitted: the card of the item shows the job to everyone.
    const { job } = await service.admit(admission());
    expect(await read()).toEqual(STALE_FOR_WORKSPACE);

    // A repeated form creates nothing, so nothing has changed.
    await service.admit(admission());
    expect(await read()).toEqual(ALL_CACHED);

    // Cancelled while it waited: the item is free again.
    await service.cancel('author', job.id);
    expect(await read()).toEqual(STALE_FOR_WORKSPACE);
  });

  it('keeps cached reads when a cancel only flags a job that still runs', async () => {
    const { service, prisma, cache } = setup();
    const { job } = await service.admit(admission());
    Object.assign(prisma.rows[0], {
      status: 'RUNNING',
      leaseToken: 'lease-1',
      leaseUntil: new Date(Date.now() + 60_000),
    });
    const { read } = await cachedReads(cache);

    await service.cancel('author', job.id);

    expect(prisma.rows[0].status).toBe('RUNNING');
    expect(await read()).toEqual(ALL_CACHED);
  });

  it('makes every member read the workspace again when a job is retried', async () => {
    const { service, prisma, cache } = setup();
    const { job } = await service.admit(admission());
    Object.assign(prisma.rows[0], {
      status: 'PARTIAL',
      finishedAt: new Date(),
      expiresAt: new Date(),
    });
    const { read } = await cachedReads(cache);

    await service.retry('author', job.id);

    expect(prisma.rows[0].status).toBe('QUEUED');
    expect(await read()).toEqual(STALE_FOR_WORKSPACE);
  });

  it('returns a partial job to the queue under the same id', async () => {
    const { service, prisma, runner } = setup();
    const { job } = await service.admit(admission({ payload: { drafts: 1 } }));
    Object.assign(prisma.rows[0], {
      status: 'PARTIAL',
      progressCompleted: 3,
      failedCount: 1,
      failures: [{ stepKey: 'channel-4' }],
      attemptCount: 2,
      deadlineAt: new Date(Date.now() - 60_000),
      cancelRequestedAt: new Date(),
      acknowledgedAt: new Date(),
      startedAt: new Date(),
      finishedAt: new Date(),
      expiresAt: new Date(),
    });
    runner.wake.mockClear();

    const retried = await service.retry('author', job.id);

    expect(retried).toMatchObject({
      id: job.id,
      status: 'QUEUED',
      progress: { completed: 3, failed: 0 },
      failures: [],
      canCancel: true,
      acknowledgedAt: null,
    });
    // Kept for the handler; never deleted by retention while it runs again.
    expect(prisma.rows[0]).toMatchObject({
      payload: { drafts: 1 },
      attemptCount: 0,
      // Passed already: it must neither jump the queue nor forbid retries.
      deadlineAt: null,
      cancelRequestedAt: null,
      startedAt: null,
      finishedAt: null,
      expiresAt: null,
    });
    expect(runner.wake).toHaveBeenCalledTimes(1);
    expect((await service.listActive('author')).items).toHaveLength(1);

    // A second click answers with the queued job and changes nothing.
    prisma.rows[0].attemptCount = 1;
    await expect(service.retry('author', job.id)).resolves.toMatchObject({
      id: job.id,
      status: 'QUEUED',
    });
    expect(prisma.rows[0].attemptCount).toBe(1);
    expect(runner.wake).toHaveBeenCalledTimes(1);
  });

  it('keeps a deadline that is still ahead when a job is retried', async () => {
    const { service, prisma } = setup();
    const deadlineAt = new Date(Date.now() + 3_600_000);
    const { job } = await service.admit(admission({ deadlineAt }));
    prisma.rows[0].status = 'FAILED';

    await service.retry('author', job.id);

    expect(prisma.rows[0]).toMatchObject({ status: 'QUEUED', deadlineAt });
  });

  it('refuses to retry what is not a partial or failed job of a live kind', async () => {
    const { service, prisma, runner, authorize } = setup();
    const { job } = await service.admit(admission());
    runner.wake.mockClear();
    const refused = (userId = 'author') =>
      service.retry(userId, job.id).then(
        () => 'retried',
        (error: { response: { code: string } }) => error.response.code,
      );

    for (const status of ['SUCCEEDED', 'CANCELLED']) {
      prisma.rows[0].status = status;
      expect(await refused()).toBe('WORKSPACE_JOB_NOT_RETRYABLE');
    }
    prisma.rows[0].status = 'FAILED';
    authorize.mockImplementation((_user, _job, action) =>
      Promise.resolve(action === 'view'),
    );
    expect(await refused('viewer')).toBe('WORKSPACE_JOB_FORBIDDEN');
    authorize.mockResolvedValue(false);
    expect(await refused('colleague')).toBe('WORKSPACE_JOB_NOT_FOUND');

    // It took its process down five times: no button, no retry.
    authorize.mockImplementation((userId) =>
      Promise.resolve(userId === 'author'),
    );
    prisma.rows[0].errorCode = 'WORKSPACE_JOB_ATTEMPTS_EXHAUSTED';
    expect(await refused()).toBe('WORKSPACE_JOB_NOT_RETRYABLE');
    expect((await service.get('author', job.id)).canRetry).toBe(false);
    prisma.rows[0].errorCode = null;
    expect((await service.get('author', job.id)).canRetry).toBe(true);

    prisma.rows[0].kind = 'retired.kind';
    expect(await refused()).toBe('WORKSPACE_JOB_NOT_RETRYABLE');
    expect(prisma.rows[0].status).toBe('FAILED');
    expect(runner.wake).not.toHaveBeenCalled();
  });

  it('does not retry while the subject has another active job', async () => {
    const { service, prisma } = setup();
    const first = await service.admit(admission());
    prisma.rows[0].status = 'FAILED';
    const second = await service.admit(
      admission({ idempotencyKey: 'key-00000002' }),
    );

    await expect(service.retry('author', first.job.id)).rejects.toMatchObject({
      status: 409,
      response: {
        code: 'WORKSPACE_JOB_SUBJECT_BUSY',
        details: { jobId: second.job.id },
      },
    });
    expect(prisma.rows[0].status).toBe('FAILED');

    // The blocking job ended between the refused write and the lookup.
    prisma.rows[1].status = 'SUCCEEDED';
    prisma.workspaceJob.updateMany.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    await expect(service.retry('author', first.job.id)).resolves.toMatchObject({
      status: 'QUEUED',
    });
  });

  it('lists unseen jobs of the author and lets only the author acknowledge', async () => {
    const { service, prisma } = setup();
    const { job } = await service.admit(admission());

    // An unfinished job has no outcome to confirm yet.
    await expect(service.acknowledge('author', job.id)).rejects.toMatchObject({
      status: 409,
      response: { code: 'WORKSPACE_JOB_NOT_FINISHED' },
    });
    expect(prisma.rows[0].acknowledgedAt).toBeNull();
    prisma.rows[0].status = 'PARTIAL';

    await expect(
      service.acknowledge('colleague', job.id),
    ).rejects.toMatchObject({
      response: { code: 'WORKSPACE_JOB_NOT_FOUND' },
    });
    expect((await service.listActive('author')).items).toHaveLength(1);
    expect(prisma.workspaceJob.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          workspaceId: 'w1',
          actorUserId: 'author',
          acknowledgedAt: null,
        },
        take: 20,
      }),
    );

    await service.acknowledge('author', job.id);
    await service.acknowledge('author', job.id);

    expect((await service.listActive('author')).items).toHaveLength(0);
    expect(prisma.rows[0].acknowledgedAt).toBeInstanceOf(Date);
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

  it('carries the instant of the last write, so a client can order two answers', async () => {
    const updatedAt = new Date('2026-12-12T10:00:07.123Z');
    const job = toWorkspaceJob(await row({ updatedAt }), manager);
    expect(job.updatedAt).toBe('2026-12-12T10:00:07.123Z');
  });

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
  });

  it('reads a validated request body, whose nested items are class instances', () => {
    class ItemDto {
      constructor(readonly postId: string) {}
    }

    expect(stableJson({ items: [new ItemDto('p1')] })).toBe(
      stableJson({ items: [{ postId: 'p1' }] }),
    );
    expect(stableJson({ items: [new ItemDto('p1')] })).not.toBe(
      stableJson({ items: [new ItemDto('p2')] }),
    );
  });

  it.each([new Map([['a', 1]]), new Set([1]), Buffer.from('a'), /a/u])(
    'refuses %p, whose content its fields do not show',
    (value) => {
      expect(() => stableJson({ items: value })).toThrow(TypeError);
    },
  );
});
