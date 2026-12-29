import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { ResponseCacheService } from '../../../common/response-cache.service';
import { PrismaModule } from '../../../prisma/prisma.module';
import { PrismaService } from '../../../prisma/prisma.service';
import { OperationsShutdownService } from '../operations-shutdown.service';
import { ScheduledTasksService } from '../scheduled-tasks/scheduled-tasks.service';
import {
  ALL_CACHED,
  cachedReads,
  STALE_FOR_WORKSPACE,
} from './__fixtures__/cached-reads';
import {
  WorkspaceJobRegistry,
  WorkspaceJobStop,
  type WorkspaceJobKindDefinition,
  type WorkspaceJobKeepingContext,
  type WorkspaceJobRunResult,
} from './workspace-job-registry.service';
import { WORKSPACE_JOB_LEASE_MS } from './workspace-job-run-session';
import { WorkspaceJobRunner } from './workspace-job-runner.service';
import { WORKSPACE_JOB_RETENTION_MS } from './workspace-job.mapper';

type Row = Record<string, unknown> & { id: string };
type Where = Record<string, unknown>;
type Handler = (
  context: WorkspaceJobKeepingContext,
) => Promise<WorkspaceJobRunResult>;

const HOUR = 3_600_000;

function matches(row: Row, where: Where): boolean {
  return Object.entries(where).every(([field, expected]) => {
    if (field === 'OR') {
      return (expected as Where[]).some((arm) => matches(row, arm));
    }
    const actual = row[field];
    if (!expected || typeof expected !== 'object' || expected instanceof Date) {
      return actual === expected;
    }
    return Object.entries(expected).every(([operator, value]) => {
      if (operator === 'in') return (value as unknown[]).includes(actual);
      if (operator === 'notIn') return !(value as unknown[]).includes(actual);
      if (operator === 'not') return actual !== value;
      if (!(actual instanceof Date)) return false;
      const difference = actual.getTime() - (value as Date).getTime();
      if (operator === 'lt') return difference < 0;
      if (operator === 'lte') return difference <= 0;
      return operator === 'gt' ? difference > 0 : difference >= 0;
    });
  });
}

/** The job table shared by every "process" of a test. */
function jobTable() {
  const rows: Row[] = [];
  const database = { down: false };
  const hit = (where: Where) => {
    if (database.down) throw new Error('database is unreachable');
    return rows.filter((row) => matches(row, where));
  };
  const time = (value: unknown) =>
    value instanceof Date ? value.getTime() : Number.POSITIVE_INFINITY;
  const earliest = (list: Row[], field: string) =>
    list
      .map((row) => row[field])
      .filter((value): value is Date => value instanceof Date)
      .sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
  const write = (row: Row, data: Row) => {
    for (const [field, value] of Object.entries(data)) {
      const change = value as { increment?: number; decrement?: number } | null;
      const step = change?.increment ?? -(change?.decrement ?? Number.NaN);
      row[field] = Number.isNaN(step) ? value : (row[field] as number) + step;
    }
    return row;
  };
  const workspaceJob = {
    // Nearest deadline first (none last), then oldest.
    findFirst: jest.fn(({ where }: { where: Where }) =>
      Promise.resolve().then(
        () =>
          hit(where).sort(
            (a, b) =>
              time(a.deadlineAt) - time(b.deadlineAt) ||
              time(a.createdAt) - time(b.createdAt),
          )[0] ?? null,
      ),
    ),
    aggregate: jest.fn(({ where }: { where: Where }) =>
      Promise.resolve().then(() => ({
        _min: {
          nextAttemptAt: earliest(hit(where), 'nextAttemptAt'),
          leaseUntil: earliest(hit(where), 'leaseUntil'),
          deadlineAt: earliest(hit(where), 'deadlineAt'),
        },
      })),
    ),
    updateManyAndReturn: jest.fn(
      ({ where, data }: { where: Where; data: Row }) =>
        Promise.resolve().then(() =>
          hit(where).map((row) => ({ ...write(row, data) })),
        ),
    ),
    updateMany: jest.fn(({ where, data }: { where: Where; data: Row }) =>
      Promise.resolve().then(() => ({
        count: hit(where).map((row) => write(row, data)).length,
      })),
    ),
  };
  const add = (changes: Partial<Row> = {}) => {
    const row: Row = {
      id: `job-${rows.length + 1}`,
      workspaceId: 'w1',
      actorUserId: 'author',
      kind: 'cross_promotion.schedule',
      status: 'QUEUED',
      payload: { drafts: 1 },
      phase: 'VALIDATING',
      progressCompleted: 0,
      progressTotal: 3,
      failedCount: 0,
      failures: [],
      errorCode: null,
      attemptCount: 0,
      deadlineAt: null,
      nextAttemptAt: null,
      leaseToken: null,
      leaseUntil: null,
      cancelRequestedAt: null,
      startedAt: null,
      finishedAt: null,
      expiresAt: null,
      createdAt: new Date(Date.now() + rows.length),
      ...changes,
    };
    rows.push(row);
    return row;
  };
  return { rows, database, workspaceJob, add };
}

/** One API process: its own registry and runner over the shared table. */
function startProcess(
  table: ReturnType<typeof jobTable>,
  run?: Handler,
  cache = new ResponseCacheService(),
  result?: WorkspaceJobKindDefinition['result'],
) {
  const registry = new WorkspaceJobRegistry();
  if (run) {
    registry.register({
      kind: 'cross_promotion.schedule',
      authorize: () => Promise.resolve(true),
      run,
      result,
    });
    registry.register({
      kind: 'channels.sync_all',
      background: true,
      authorize: () => Promise.resolve(true),
      run,
    });
  }
  return new WorkspaceJobRunner(
    table as unknown as PrismaService,
    registry,
    cache,
  );
}

function gate() {
  let open = () => undefined as void;
  const closed = new Promise<void>((resolve) => (open = resolve));
  return { closed, open };
}

/** Three steps: checkpoint, "remote call", progress. */
const threeSteps =
  (remote: (step: number, jobId: string) => unknown): Handler =>
  async ({ job, checkpoint, progress }) => {
    for (let step = 1; step <= 3; step += 1) {
      await checkpoint();
      await remote(step, job.id);
      await progress({ phase: 'CREATING_POSTS', completed: step });
    }
    return { status: 'SUCCEEDED' };
  };

const settle = async () => {
  for (let turn = 0; turn < 10; turn += 1) {
    await jest.advanceTimersByTimeAsync(0);
  }
};

describe('WorkspaceJobRunner', () => {
  const logged = {} as Record<'log' | 'warn' | 'error', jest.SpyInstance>;

  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-12T10:00:00Z') });
    for (const level of ['log', 'warn', 'error'] as const) {
      logged[level] = jest
        .spyOn(Logger.prototype, level)
        .mockImplementation(() => undefined);
    }
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('does nothing without kinds and checks briefly after startup when idle', async () => {
    const table = jobTable();
    startProcess(table).onApplicationBootstrap();
    await settle();
    expect(table.workspaceJob.findFirst).not.toHaveBeenCalled();

    startProcess(table, threeSteps(jest.fn())).onApplicationBootstrap();
    await settle();

    expect(table.workspaceJob.findFirst).toHaveBeenCalledTimes(1);
    expect(table.workspaceJob.aggregate).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(1);
  });

  it('runs an admitted job to its outcome and falls idle again', async () => {
    const table = jobTable();
    const job = table.add();
    const remote = jest.fn();
    const attempts: number[] = [];

    startProcess(table, (context) => {
      attempts.push(context.job.attemptCount);
      return threeSteps(remote)(context);
    }).wake();
    await settle();

    expect(remote).toHaveBeenCalledTimes(3);
    expect(attempts).toEqual([1]);
    // One summary line per job, none per step.
    expect(logged.log).toHaveBeenCalledTimes(1);
    expect(job).toMatchObject({
      status: 'SUCCEEDED',
      progressCompleted: 3,
      leaseToken: null,
      leaseUntil: null,
      payload: Prisma.DbNull,
    });
    const finishedAt = job.finishedAt as Date;
    expect(job.startedAt).toBeInstanceOf(Date);
    expect((job.expiresAt as Date).getTime()).toBe(
      finishedAt.getTime() + WORKSPACE_JOB_RETENTION_MS,
    );
    expect(jest.getTimerCount()).toBe(0);
  });

  it('makes every member read the workspace again once a job has ended, not while it runs', async () => {
    const table = jobTable();
    const job = table.add();
    const step = gate();
    const { cache, read } = await cachedReads();

    startProcess(
      table,
      threeSteps(() => step.closed),
      cache,
    ).wake();
    await settle();
    // Progress is polled from the job itself; a step clears nothing.
    expect(job.status).toBe('RUNNING');
    expect(await read()).toEqual(ALL_CACHED);

    step.open();
    await settle();
    expect(job.status).toBe('SUCCEEDED');
    expect(await read()).toEqual(STALE_FOR_WORKSPACE);
  });

  it('makes members read again after a failed job too, but not for a job that waits to be retried', async () => {
    const table = jobTable();
    const job = table.add();
    const { cache, read } = await cachedReads();
    let outcome: () => Promise<WorkspaceJobRunResult> = () =>
      Promise.reject(new Error('database blip'));

    startProcess(table, () => outcome(), cache).wake();
    await settle();
    expect(job).toMatchObject({ status: 'QUEUED', attemptCount: 1 });
    expect(await read()).toEqual(ALL_CACHED);

    outcome = () =>
      Promise.resolve({ status: 'FAILED', errorCode: 'PLAN_NOT_FOUND' });
    await jest.advanceTimersByTimeAsync(15_100);
    await settle();
    expect(job.status).toBe('FAILED');
    expect(await read()).toEqual(STALE_FOR_WORKSPACE);
  });

  it('makes members read again when a waiting job is cancelled by the runner', async () => {
    const table = jobTable();
    const job = table.add();
    const { cache, read } = await cachedReads();

    startProcess(
      table,
      () => {
        // Another process accepted the cancel; this one has not read it yet.
        job.cancelRequestedAt = new Date();
        return Promise.reject(new Error('database blip'));
      },
      cache,
    ).wake();
    await settle();

    expect(job.status).toBe('CANCELLED');
    expect(await read()).toEqual(STALE_FOR_WORKSPACE);
  });

  const failure = {
    stepKey: 'channel-1',
    channel: null,
    error: { code: 'TELEGRAM_FORBIDDEN' },
    retryable: false,
  };
  // The handler's own answer is told apart from an end it did not report.
  it.each<[string, Handler, string, unknown]>([
    [
      'the failures of a finished job',
      () => Promise.resolve({ status: 'PARTIAL', failures: [failure] }),
      'PARTIAL',
      [failure],
    ],
    [
      'no failures of a job that has none',
      () => Promise.resolve({ status: 'SUCCEEDED' }),
      'SUCCEEDED',
      [],
    ],
    [
      'an unknown end after a crash in a step',
      async ({ checkpoint }) => {
        await checkpoint();
        throw new Error('killed');
      },
      'FAILED',
      null,
    ],
    [
      'an unknown end after a cancel',
      () => Promise.reject(new WorkspaceJobStop('cancel')),
      'CANCELLED',
      null,
    ],
  ])(
    'keeps the step results with the final status, told %s',
    async (_name, run, status, failures) => {
      const table = jobTable();
      const job = table.add({ result: 'of an earlier attempt' });
      const result = jest.fn().mockResolvedValue({ a: 'DONE' });

      startProcess(table, run, undefined, result).wake();
      await settle();

      expect(result).toHaveBeenCalledTimes(1);
      expect(result).toHaveBeenCalledWith(
        expect.objectContaining({ workspaceId: 'w1' }),
        failures,
      );
      expect(job).toMatchObject({ status, result: { a: 'DONE' } });
    },
  );

  it('works the results out from the payload the last run kept', async () => {
    const table = jobTable();
    table.add();
    const result = jest.fn().mockResolvedValue({});
    startProcess(
      table,
      ({ keep }) => {
        keep({ drafts: 2 });
        return Promise.resolve({ status: 'SUCCEEDED' });
      },
      undefined,
      result,
    ).wake();
    await settle();
    expect(result).toHaveBeenCalledWith(
      expect.objectContaining({ payload: { drafts: 2 } }),
      [],
    );
  });

  it('ends a job whose results cannot be read, without an older one', async () => {
    const table = jobTable();
    const job = table.add({ result: 'of an earlier attempt' });

    startProcess(
      table,
      () => Promise.resolve({ status: 'SUCCEEDED' }),
      undefined,
      () => Promise.reject(new Error('database blip')),
    ).wake();
    await settle();

    expect(job).toMatchObject({ status: 'SUCCEEDED', result: Prisma.DbNull });
    expect(logged.warn).toHaveBeenCalledTimes(1);
  });

  it('keeps the payload and a capped failure list of an unfinished job', async () => {
    const table = jobTable();
    const partial = table.add();
    // Too close to its deadline for an automatic retry.
    const broken = table.add({ deadlineAt: new Date(Date.now() + 10_000) });
    const failures = Array.from({ length: 60 }, (_, index) => ({
      stepKey: `channel-${index}`,
      channel: null,
      error: { code: 'TELEGRAM_FORBIDDEN' },
      retryable: false,
    }));

    startProcess(table, ({ job }) =>
      job.id === broken.id
        ? Promise.reject(new Error('unexpected'))
        : Promise.resolve({ status: 'PARTIAL', failures }),
    ).wake();
    await settle();

    expect(partial).toMatchObject({ status: 'PARTIAL', failedCount: 60 });
    expect(partial.failures).toHaveLength(50);
    expect(partial.payload).toEqual({ drafts: 1 });
    expect(broken).toMatchObject({
      status: 'FAILED',
      errorCode: 'WORKSPACE_JOB_FAILED',
      payload: { drafts: 1 },
    });
  });

  it('takes the nearest deadline first and runs at most three jobs at once', async () => {
    const table = jobTable();
    const at = (hours: number) => new Date(Date.now() + hours * HOUR);
    table.add();
    table.add({ deadlineAt: at(3) });
    table.add({ deadlineAt: at(1) });
    table.add({ deadlineAt: at(2) });
    table.add();
    const started: string[] = [];
    const step = gate();

    startProcess(
      table,
      threeSteps((index, jobId) => {
        if (index === 1) started.push(jobId);
        return step.closed;
      }),
    ).wake();
    await settle();
    expect(started).toEqual(['job-3', 'job-4', 'job-2']);

    step.open();
    await settle();
    expect(started).toEqual(['job-3', 'job-4', 'job-2', 'job-1', 'job-5']);
    expect(table.rows.every((row) => row.status === 'SUCCEEDED')).toBe(true);
  });

  it('gives long background jobs a single place between them', async () => {
    const table = jobTable();
    for (let index = 0; index < 3; index += 1) {
      table.add({ kind: 'channels.sync_all' });
    }
    table.add();
    table.add();
    const started: string[] = [];
    const steps = new Map(table.rows.map(({ id }) => [id, gate()]));
    startProcess(
      table,
      threeSteps((index, jobId) => {
        if (index === 1) started.push(jobId);
        return steps.get(jobId)?.closed;
      }),
    ).wake();
    await settle();
    expect(started).toEqual(['job-1', 'job-4', 'job-5']);

    // The places of the others do not go to a second one either.
    steps.get('job-4')?.open();
    steps.get('job-5')?.open();
    await settle();
    expect(started).toHaveLength(3);

    steps.get('job-1')?.open();
    await settle();
    expect(started).toEqual(['job-1', 'job-4', 'job-5', 'job-2']);
  });

  it('keeps one more place for a job whose post is due soon', async () => {
    const table = jobTable();
    const at = (minutes: number) => new Date(Date.now() + minutes * 60_000);
    for (let index = 0; index < 3; index += 1) table.add();
    const started: string[] = [];
    const step = gate();
    const runner = startProcess(
      table,
      threeSteps((index, jobId) => {
        if (index === 1) started.push(jobId);
        return step.closed;
      }),
    );
    runner.wake();
    await settle();

    // Neither a job without a post time nor one due later takes the place.
    table.add();
    table.add({ deadlineAt: at(120) });
    runner.wake();
    await settle();
    expect(started).toEqual(['job-1', 'job-2', 'job-3']);

    table.add({ deadlineAt: at(10) });
    table.add({ deadlineAt: at(20) });
    runner.wake();
    await settle();
    expect(started).toEqual(['job-1', 'job-2', 'job-3', 'job-6']);

    step.open();
    await settle();
    expect(table.rows.every((row) => row.status === 'SUCCEEDED')).toBe(true);
  });

  it.each([
    ['queued', {}],
    ['left by a dead process', { status: 'RUNNING', leaseUntil: new Date(0) }],
  ])(
    'takes the extra place once the post time of a %s job comes into the window',
    async (_name, state) => {
      const table = jobTable();
      for (let index = 0; index < 3; index += 1) table.add();
      const step = gate();
      const runner = startProcess(
        table,
        threeSteps(() => step.closed),
      );
      runner.wake();
      await settle();
      const later = table.add({
        ...state,
        deadlineAt: new Date(Date.now() + 40 * 60_000),
      });
      runner.wake();
      await settle();
      expect(later.startedAt).toBeNull();

      // No job ends and nothing else wakes the runner.
      await jest.advanceTimersByTimeAsync(10 * 60_000 + 100);
      await settle();

      expect(later.startedAt).not.toBeNull();
      step.open();
      await settle();
    },
  );

  it('continues a job whose process died, once its lease has run out', async () => {
    const table = jobTable();
    const startedAt = new Date(Date.now() - 30_000);
    const job = table.add({
      status: 'RUNNING',
      leaseToken: 'dead-process',
      leaseUntil: new Date(Date.now() + 60_000),
      progressCompleted: 1,
      startedAt,
    });
    const remote = jest.fn();

    startProcess(table, threeSteps(remote)).onApplicationBootstrap();
    await settle();
    // Not ours yet: the foreign lease and startup check each have a timer.
    expect(remote).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(2);

    await jest.advanceTimersByTimeAsync(60_100);
    await settle();

    expect(job).toMatchObject({ status: 'SUCCEEDED', progressCompleted: 3 });
    expect(job.startedAt).toBe(startedAt);
    expect(jest.getTimerCount()).toBe(1);
  });

  it('lets only one of two processes run a job', async () => {
    const table = jobTable();
    const job = table.add();
    const step = gate();
    const remote = jest.fn(() => step.closed);
    const processes = [
      startProcess(table, threeSteps(remote)),
      startProcess(table, threeSteps(remote)),
    ];

    processes.forEach((runner) => runner.wake());
    await settle();
    expect(remote).toHaveBeenCalledTimes(1);

    step.open();
    await settle();
    expect(remote).toHaveBeenCalledTimes(3);
    expect(job.status).toBe('SUCCEEDED');
    await Promise.all(processes.map((runner) => runner.drainForShutdown()));
  });

  it('cancels a running job before its next step', async () => {
    const table = jobTable();
    const job = table.add();
    const step = gate();
    const remote = jest.fn(() => step.closed);
    const runner = startProcess(table, threeSteps(remote));

    runner.wake();
    await settle();
    runner.notifyCancel(job.id);
    step.open();
    await settle();

    expect(remote).toHaveBeenCalledTimes(1);
    expect(job).toMatchObject({
      status: 'CANCELLED',
      progressCompleted: 1,
      leaseToken: null,
      payload: Prisma.DbNull,
    });
    expect(job.finishedAt).toBeInstanceOf(Date);
  });

  it('hands a running job back on shutdown and the next process continues it', async () => {
    const table = jobTable();
    const job = table.add();
    const step = gate();
    const remote = jest.fn(() => step.closed);
    const old = startProcess(table, threeSteps(remote));

    old.wake();
    await settle();
    const stopping = old.drainForShutdown();
    step.open();
    await settle();
    await stopping;

    // The step in flight ended; the job waits in the queue with its progress.
    expect(remote).toHaveBeenCalledTimes(1);
    expect(job).toMatchObject({
      status: 'QUEUED',
      progressCompleted: 1,
      leaseToken: null,
      nextAttemptAt: null,
      // A planned stop is not a failed attempt.
      attemptCount: 0,
    });
    const reads = table.workspaceJob.findFirst.mock.calls.length;
    old.wake();
    await settle();
    expect(table.workspaceJob.findFirst).toHaveBeenCalledTimes(reads);

    startProcess(table, threeSteps(jest.fn())).onApplicationBootstrap();
    await settle();
    expect(job).toMatchObject({ status: 'SUCCEEDED', progressCompleted: 3 });
  });

  it('continues a job handed back after the new process starts idle', async () => {
    const table = jobTable();
    const step = gate();
    const remote = jest.fn((number: number) =>
      number === 1 ? step.closed : undefined,
    );
    const completed = new Set<number>();
    const run: Handler = async ({ checkpoint, progress }) => {
      for (let number = 1; number <= 3; number += 1) {
        if (completed.has(number)) continue;
        await checkpoint();
        await remote(number);
        completed.add(number);
        await progress({ phase: 'CREATING_POSTS', completed: number });
      }
      return { status: 'SUCCEEDED' };
    };
    const next = startProcess(table, run);
    next.onApplicationBootstrap();
    await settle();
    const job = table.add();
    const old = startProcess(table, run);
    old.wake();
    await settle();
    const stopping = old.drainForShutdown();
    step.open();
    await settle();
    await stopping;
    expect(job.status).toBe('QUEUED');

    await jest.advanceTimersByTimeAsync(60_100);
    await settle();
    expect(job.status).toBe('SUCCEEDED');
    expect(remote.mock.calls.map(([number]) => number)).toEqual([1, 2, 3]);
    await next.drainForShutdown();
  });

  it('rechecks a foreign lease when its owner hands the job back early', async () => {
    const table = jobTable();
    const step = gate();
    const completed = new Set<number>();
    const remote = jest.fn((number: number) =>
      number === 1 ? step.closed : undefined,
    );
    const run: Handler = async ({ checkpoint, progress }) => {
      for (let number = 1; number <= 3; number += 1) {
        if (completed.has(number)) continue;
        await checkpoint();
        await remote(number);
        completed.add(number);
        await progress({ phase: 'CREATING_POSTS', completed: number });
      }
      return { status: 'SUCCEEDED' };
    };
    const job = table.add();
    const old = startProcess(table, run);
    old.wake();
    await settle();
    const next = startProcess(table, run);
    next.onApplicationBootstrap();
    await settle();
    const stopping = old.drainForShutdown();
    step.open();
    await settle();
    await stopping;
    expect(job.status).toBe('QUEUED');
    await jest.advanceTimersByTimeAsync(60_100);
    await settle();
    expect(job.status).toBe('SUCCEEDED');
    expect(remote.mock.calls.map(([number]) => number)).toEqual([1, 2, 3]);
    await next.drainForShutdown();
  });

  it('ends startup checks and stops them on shutdown', async () => {
    const table = jobTable();
    const runner = startProcess(table, threeSteps(jest.fn()));
    runner.onApplicationBootstrap();
    await settle();
    await jest.advanceTimersByTimeAsync(11 * 60_000);
    await settle();
    const reads = table.workspaceJob.findFirst.mock.calls.length;
    expect(reads).toBe(11);
    await jest.advanceTimersByTimeAsync(60_000);
    expect(table.workspaceJob.findFirst).toHaveBeenCalledTimes(reads);
    const stopped = startProcess(table, threeSteps(jest.fn()));
    stopped.onApplicationBootstrap();
    await settle();
    await stopped.drainForShutdown();
    const afterStop = table.workspaceJob.findFirst.mock.calls.length;
    await jest.advanceTimersByTimeAsync(11 * 60_000);
    expect(table.workspaceJob.findFirst).toHaveBeenCalledTimes(afterStop);
    await runner.drainForShutdown();
  });

  it('does not finish a job that another executor took over', async () => {
    const table = jobTable();
    const job = table.add();
    const { cache, read } = await cachedReads();

    startProcess(
      table,
      () => {
        Object.assign(job, {
          leaseToken: 'other-process',
          progressCompleted: 2,
        });
        return Promise.resolve({ status: 'SUCCEEDED' });
      },
      cache,
    ).wake();
    await settle();

    expect(job).toMatchObject({
      status: 'RUNNING',
      leaseToken: 'other-process',
      progressCompleted: 2,
      finishedAt: null,
    });
    // The job still holds its item: nothing has changed for the members.
    expect(await read()).toEqual(ALL_CACHED);
  });

  it('tries a broken job again with growing pauses, five times at most', async () => {
    const table = jobTable();
    const job = table.add();
    const ranAt: number[] = [];
    const run = jest.fn(() => {
      ranAt.push(Date.now());
      return Promise.reject(new Error('database blip'));
    });
    startProcess(table, run).wake();
    await settle();

    for (const [attempt, pause] of [
      15_000, 60_000, 300_000, 900_000,
    ].entries()) {
      expect(run).toHaveBeenCalledTimes(attempt + 1);
      expect(job).toMatchObject({
        status: 'QUEUED',
        attemptCount: attempt + 1,
        leaseToken: null,
        payload: { drafts: 1 },
      });
      expect((job.nextAttemptAt as Date).getTime()).toBe(
        ranAt[attempt] + pause,
      );
      // Not a moment earlier, and with a single timer in between.
      expect(jest.getTimerCount()).toBe(1);
      await jest.advanceTimersByTimeAsync(pause - 1_000);
      expect(run).toHaveBeenCalledTimes(attempt + 1);
      await jest.advanceTimersByTimeAsync(1_100);
      await settle();
    }

    expect(run).toHaveBeenCalledTimes(5);
    expect(job).toMatchObject({
      status: 'FAILED',
      errorCode: 'WORKSPACE_JOB_FAILED',
      payload: { drafts: 1 },
    });
    expect(jest.getTimerCount()).toBe(0);
  });

  it('finishes a job that broke between two steps, repeating none', async () => {
    const table = jobTable();
    const job = table.add();
    const sent = new Set<number>();
    const remote = jest.fn();
    let blips = 1;

    // Resumable: a step that is already done is skipped.
    startProcess(table, async ({ checkpoint, progress }) => {
      for (let step = 1; step <= 3; step += 1) {
        if (!sent.has(step)) {
          await checkpoint();
          remote(step);
          sent.add(step);
        }
        await progress({ phase: 'CREATING_POSTS', completed: step });
        if (step === 1 && blips-- > 0) throw new Error('database blip');
      }
      return { status: 'SUCCEEDED' };
    }).wake();
    await settle();
    expect(job).toMatchObject({ status: 'QUEUED', progressCompleted: 1 });

    await jest.advanceTimersByTimeAsync(15_100);
    await settle();
    expect(remote.mock.calls).toEqual([[1], [2], [3]]);
    expect(job).toMatchObject({
      status: 'SUCCEEDED',
      progressCompleted: 3,
      attemptCount: 2,
      nextAttemptAt: null,
    });
  });

  it('never repeats on its own a step whose outcome is unknown', async () => {
    const table = jobTable();
    const job = table.add();
    // The call may have reached Telegram before the error came back.
    const remote = jest.fn((step: number) => {
      if (step === 2) throw new Error('socket hang up');
    });

    startProcess(table, threeSteps(remote)).wake();
    await settle();
    await jest.advanceTimersByTimeAsync(900_000);

    expect(remote).toHaveBeenCalledTimes(2);
    expect(job).toMatchObject({
      status: 'FAILED',
      errorCode: 'WORKSPACE_JOB_STEP_UNCERTAIN',
      progressCompleted: 1,
      nextAttemptAt: null,
      payload: { drafts: 1 },
    });
  });

  it('tries again later when the lease could not be confirmed before a step', async () => {
    const table = jobTable();
    const job = table.add();
    const remote = jest.fn();
    let outages = 1;

    startProcess(table, async (context) => {
      if (outages-- > 0) {
        // The database is away for almost the whole lease.
        table.database.down = true;
        jest.advanceTimersByTime(WORKSPACE_JOB_LEASE_MS - 10_000);
        await context.checkpoint().finally(() => {
          table.database.down = false;
        });
      }
      return threeSteps(remote)(context);
    }).wake();
    await settle();

    expect(remote).not.toHaveBeenCalled();
    expect(job).toMatchObject({ status: 'QUEUED', attemptCount: 1 });
    expect((job.nextAttemptAt as Date).getTime()).toBe(Date.now() + 15_000);

    await jest.advanceTimersByTimeAsync(15_100);
    await settle();
    expect(job.status).toBe('SUCCEEDED');
  });

  it('cancels at once a job that broke with an unread cancel request', async () => {
    const table = jobTable();
    const job = table.add();

    startProcess(table, () => {
      // Another process accepted the cancel; this one has not read it yet.
      job.cancelRequestedAt = new Date();
      return Promise.reject(new Error('database blip'));
    }).wake();
    await settle();

    expect(job).toMatchObject({
      status: 'CANCELLED',
      nextAttemptAt: null,
      payload: Prisma.DbNull,
    });
    expect(job.finishedAt).toBeInstanceOf(Date);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('never schedules a retry at or after the deadline', async () => {
    const table = jobTable();
    const late = table.add({ deadlineAt: new Date(Date.now() + 15_000) });
    const early = table.add({ deadlineAt: new Date(Date.now() + 16_000) });

    startProcess(table, () => Promise.reject(new Error('blip'))).wake();
    await settle();

    expect(late.status).toBe('FAILED');
    expect(early).toMatchObject({ status: 'QUEUED', attemptCount: 1 });
  });

  it('fails a job that keeps taking its process down', async () => {
    const table = jobTable();
    const job = table.add({
      status: 'RUNNING',
      attemptCount: 5,
      leaseToken: 'dead-process',
      leaseUntil: new Date(Date.now() - 1_000),
    });
    const run = jest.fn();

    startProcess(table, run).wake();
    await settle();

    expect(run).not.toHaveBeenCalled();
    expect(job).toMatchObject({
      status: 'FAILED',
      errorCode: 'WORKSPACE_JOB_ATTEMPTS_EXHAUSTED',
      attemptCount: 6,
    });
  });

  it('slows down while the database keeps failing and says so once', async () => {
    const table = jobTable();
    const job = table.add();
    const reads = table.workspaceJob.findFirst;
    const runner = startProcess(table, threeSteps(jest.fn()));
    table.database.down = true;

    runner.wake();
    await settle();
    for (const pause of [15_000, 60_000, 300_000, 900_000, 900_000]) {
      const before = reads.mock.calls.length;
      await jest.advanceTimersByTimeAsync(pause - 1_000);
      expect(reads).toHaveBeenCalledTimes(before);
      await jest.advanceTimersByTimeAsync(1_100);
      expect(reads).toHaveBeenCalledTimes(before + 1);
    }
    expect(logged.warn).toHaveBeenCalledTimes(1);
    expect(job.status).toBe('QUEUED');

    table.database.down = false;
    await jest.advanceTimersByTimeAsync(900_100);
    await settle();
    expect(job.status).toBe('SUCCEEDED');
    expect(jest.getTimerCount()).toBe(0);
  });

  it('reruns a job whose outcome could not be written, after its lease', async () => {
    const table = jobTable();
    const job = table.add();
    let runs = 0;

    startProcess(table, async ({ checkpoint, progress }) => {
      runs += 1;
      await checkpoint();
      await progress({ phase: 'SAVING', completed: 3 });
      if (runs === 1) table.database.down = true;
      return { status: 'SUCCEEDED' };
    }).wake();
    await settle();
    expect(job).toMatchObject({ status: 'RUNNING', progressCompleted: 3 });
    expect(logged.warn).toHaveBeenCalledWith(
      expect.stringContaining('WORKSPACE_JOB_FINISH_FAILED'),
    );

    table.database.down = false;
    await jest.advanceTimersByTimeAsync(15_100);
    await jest.advanceTimersByTimeAsync(WORKSPACE_JOB_LEASE_MS);
    await settle();
    expect(runs).toBe(2);
    expect(job.status).toBe('SUCCEEDED');
  });

  it('leaves a job of an unregistered kind untouched', async () => {
    const table = jobTable();
    const retired = table.add({ kind: 'retired.kind' });

    startProcess(table, threeSteps(jest.fn())).wake();
    await settle();

    expect(retired).toMatchObject({ status: 'QUEUED', leaseToken: null });
    expect(jest.getTimerCount()).toBe(0);
  });

  it('ends a requeued job that was cancelled meanwhile without a remote call', async () => {
    const table = jobTable();
    const job = table.add({ cancelRequestedAt: new Date() });
    const remote = jest.fn();

    startProcess(table, threeSteps(remote)).wake();
    await settle();

    expect(remote).not.toHaveBeenCalled();
    expect(job.status).toBe('CANCELLED');
  });

  it('does not lose a job admitted while the queue is being read', async () => {
    const table = jobTable();
    const read = gate();
    table.workspaceJob.findFirst.mockImplementationOnce(() =>
      read.closed.then(() => null as never),
    );
    const runner = startProcess(table, threeSteps(jest.fn()));

    runner.wake();
    await settle();
    const job = table.add();
    runner.wake();
    read.open();
    await settle();

    expect(job.status).toBe('SUCCEEDED');
  });

  describe('while a claim is still in flight', () => {
    /** The claim is stored, but the process has not seen the answer yet. */
    const claiming = (table: ReturnType<typeof jobTable>) => {
      const answer = gate();
      const write = table.workspaceJob.updateManyAndReturn;
      const stored = write.getMockImplementation();
      write.mockImplementationOnce(async (args) => {
        const rows = await stored?.(args);
        await answer.closed;
        return rows ?? [];
      });
      return answer;
    };

    it('hands the job back when the process stops', async () => {
      const table = jobTable();
      const job = table.add();
      const answer = claiming(table);
      const remote = jest.fn();
      const runner = startProcess(table, threeSteps(remote));

      runner.wake();
      await settle();
      expect(job.status).toBe('RUNNING');
      const stopping = runner.drainForShutdown();
      answer.open();
      await settle();
      await stopping;

      expect(remote).not.toHaveBeenCalled();
      expect(job).toMatchObject({ status: 'QUEUED', leaseToken: null });
    });

    it('still honours a cancel from this process', async () => {
      const table = jobTable();
      const job = table.add();
      const answer = claiming(table);
      const remote = jest.fn();
      const runner = startProcess(table, threeSteps(remote));

      runner.wake();
      await settle();
      runner.notifyCancel(job.id);
      answer.open();
      await settle();

      expect(remote).not.toHaveBeenCalled();
      expect(job.status).toBe('CANCELLED');
    });
  });

  it('stops waiting for a step after twenty seconds and names the job', async () => {
    const table = jobTable();
    const job = table.add();
    const step = gate();
    const runner = startProcess(
      table,
      threeSteps(() => step.closed),
    );

    runner.wake();
    await settle();
    const stopping = runner.drainForShutdown();
    await jest.advanceTimersByTimeAsync(20_000);
    await stopping;

    // The job keeps its lease; the next process continues it afterwards.
    expect(job.status).toBe('RUNNING');
    expect(logged.warn).toHaveBeenCalledWith(
      `WORKSPACE_JOB_SHUTDOWN_TIMEOUT cross_promotion.schedule ${job.id}`,
    );
    // A planned stop is not a failed attempt, returned once.
    expect(job.attemptCount).toBe(0);
    step.open();
    await settle();
    expect(job).toMatchObject({ status: 'QUEUED', attemptCount: 0 });
  });

  it('leaves no failed steps on a job that succeeded in a later run', async () => {
    const table = jobTable();
    const job = table.add({ failedCount: 2, progressCompleted: 1 });
    startProcess(
      table,
      threeSteps(() => undefined),
    ).wake();
    await settle();

    expect(job).toMatchObject({ status: 'SUCCEEDED', failedCount: 0 });
  });

  it('hands jobs back before the database disconnects when the app closes', async () => {
    const table = jobTable();
    const job = table.add();
    const step = gate();
    const seen: unknown[] = [];
    const app = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [
        WorkspaceJobRegistry,
        WorkspaceJobRunner,
        ResponseCacheService,
        OperationsShutdownService,
        {
          provide: ScheduledTasksService,
          useValue: { drainForShutdown: jest.fn() },
        },
      ],
    })
      .overrideProvider(PrismaService)
      .useValue({ ...table, onModuleDestroy: () => seen.push(job.status) })
      .compile();
    app.get(WorkspaceJobRegistry).register({
      kind: 'cross_promotion.schedule',
      authorize: () => Promise.resolve(true),
      run: threeSteps(() => step.closed),
    });

    app.get(WorkspaceJobRunner).wake();
    await settle();
    const closing = app.close();
    step.open();
    await settle();
    await closing;

    expect(seen).toEqual(['QUEUED']);
  });

  it('drains both workers concurrently before disconnecting and retains a long job lease', async () => {
    const table = jobTable();
    const job = table.add();
    const step = gate();
    const seen: string[] = [];
    let claim: string | null = 'scheduled-claim';
    const scheduler = {
      drainForShutdown: jest.fn(async () => {
        seen.push('scheduler');
        await new Promise<void>((resolve) => setTimeout(resolve, 11_000));
        claim = null;
      }),
    };
    const app = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [
        WorkspaceJobRegistry,
        WorkspaceJobRunner,
        ResponseCacheService,
        OperationsShutdownService,
        { provide: ScheduledTasksService, useValue: scheduler },
      ],
    })
      .overrideProvider(PrismaService)
      .useValue({ ...table, onModuleDestroy: () => seen.push('disconnect') })
      .compile();
    app.get(WorkspaceJobRegistry).register({
      kind: 'cross_promotion.schedule',
      authorize: () => Promise.resolve(true),
      run: threeSteps(() => step.closed),
    });
    const runner = app.get(WorkspaceJobRunner);
    runner.wake();
    await settle();
    const drain = jest.spyOn(runner, 'drainForShutdown');
    const closing = app.close();
    await jest.advanceTimersByTimeAsync(11_000);
    expect(scheduler.drainForShutdown).toHaveBeenCalledTimes(1);
    expect(drain).toHaveBeenCalledTimes(1);
    expect(claim).toBeNull();
    expect(seen).toEqual(['scheduler']);
    expect(job.status).toBe('RUNNING');
    expect(job.leaseToken).toBeTruthy();
    await jest.advanceTimersByTimeAsync(9_000);
    await closing;
    expect(seen).toEqual(['scheduler', 'disconnect']);
    expect(job.status).toBe('RUNNING');
    expect(job.leaseToken).toBeTruthy();
    step.open();
    await settle();
  });
});
