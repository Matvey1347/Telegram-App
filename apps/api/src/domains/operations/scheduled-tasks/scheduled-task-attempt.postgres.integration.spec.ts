import { randomUUID } from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import { ScheduledTaskLockService } from './scheduled-task-lock.service';
import { ScheduledTaskRunnerService } from './scheduled-task-runner.service';
import type {
  ScheduledTaskDefinition,
  ScheduledTaskExecutionResult,
} from './scheduled-task.types';

// Explicit opt-in only: a disposable localhost database.
const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

const taskKey = 'telegram.channels.full_sync';
const scheduledFor = new Date('2026-01-01T00:00:00.000Z');

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

integration('Scheduled task attempts with real PostgreSQL', () => {
  let db: PrismaClient;
  let workspaceId: string;
  let configId: string;

  beforeAll(async () => {
    const { hostname } = new URL(connectionString!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(hostname)) {
      throw new Error('PostgreSQL tests require a localhost database');
    }
    db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    await db.$connect();
  });

  beforeEach(async () => {
    const marker = `ZZ-366-${randomUUID()}`;
    workspaceId = (await db.workspace.create({ data: { name: marker } })).id;
    configId = (
      await db.scheduledTaskConfig.create({
        data: {
          workspaceId,
          taskKey,
          scope: 'WORKSPACE_OPERATION',
          lockKey: marker,
          notifyOnSuccess: true,
          notifyOnFailure: true,
          schedule: {
            frequency: 'INTERVAL',
            intervalMinutes: 60,
            timezone: 'UTC',
          },
          nextScheduledRunAt: scheduledFor,
        },
      })
    ).id;
  });

  afterEach(async () => {
    await db.workspace.delete({ where: { id: workspaceId } });
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  const readConfig = () =>
    db.scheduledTaskConfig.findUniqueOrThrow({ where: { id: configId } });
  const readRuns = () =>
    db.scheduledTaskRun.findMany({ where: { workspaceId } });

  /** One executor process, paused inside the task until the test settles it. */
  async function start(afterClaim?: () => Promise<unknown>) {
    const entered = deferred<void>();
    const result = deferred<ScheduledTaskExecutionResult>();
    const notify = jest.fn().mockResolvedValue(undefined);
    // Lets a test stall this executor right after its claim has committed.
    let stall = afterClaim;
    const client = {
      scheduledTaskConfig: db.scheduledTaskConfig,
      scheduledTaskRun: db.scheduledTaskRun,
      $transaction: async (work: never) => {
        const committed: unknown = await db.$transaction(work);
        const pause = stall;
        stall = undefined;
        await pause?.();
        return committed;
      },
    };
    const runner = new ScheduledTaskRunnerService(
      client as never,
      new ScheduledTaskLockService(db as never),
      { notify } as never,
    );
    const definition = {
      key: taskKey,
      name: 'Attempt fixture',
      execute: () => {
        entered.resolve();
        return result.promise;
      },
    } as unknown as ScheduledTaskDefinition;
    const done = runner.executeScheduledOccurrence(
      definition,
      await readConfig(),
    );
    await entered.promise;
    return { done, result, notify };
  }

  /** What a stalled renewal leaves behind: both fences have expired. */
  async function loseLease() {
    const expired = new Date(Date.now() - 1_000);
    await db.scheduledTaskLease.updateMany({
      where: { workspaceId },
      data: { expiresAt: expired },
    });
    await db.scheduledTaskConfig.update({
      where: { id: configId },
      data: { scheduledClaimExpiresAt: expired },
    });
  }

  type Attempt = Awaited<ReturnType<typeof start>>;
  const staleOutcomes = {
    failure: (a: Attempt) => a.result.reject(new Error('stale failure')),
    success: (a: Attempt) => a.result.resolve({ summary: 'stale success' }),
    // The transaction branch: a stale attempt must not move the schedule.
    continuation: (a: Attempt) =>
      a.result.resolve({ summary: 'stale part', continueAfterMs: 5_000 }),
  };

  describe.each(Object.entries(staleOutcomes))(
    'stale attempt ending in %s',
    (_name, finishStale) => {
      it.each(['before', 'after'])(
        'writes nothing when it finishes %s the owner',
        async (order) => {
          const a = await start();
          await loseLease();
          const b = await start();
          const finishOwner = async () => {
            b.result.resolve({ summary: 'owner' });
            await expect(b.done).resolves.toMatchObject({ status: 'SUCCESS' });
          };
          if (order === 'after') await finishOwner();
          const { nextScheduledRunAt } = await readConfig();

          finishStale(a);
          await expect(a.done).resolves.toBeNull();

          expect(a.notify).not.toHaveBeenCalled();
          expect((await readConfig()).nextScheduledRunAt).toEqual(
            nextScheduledRunAt,
          );
          if (order === 'before') {
            expect(await readRuns()).toMatchObject([{ status: 'RUNNING' }]);
            await finishOwner();
          }
          expect(b.notify).toHaveBeenCalledTimes(1);
          expect(await readRuns()).toMatchObject([
            { status: 'SUCCESS', resultSummary: 'owner', error: null },
          ]);
        },
      );
    },
  );

  it('fences the previous attempt as soon as the occurrence is claimed', async () => {
    const a = await start();
    await loseLease();

    const b = await start(async () => {
      a.result.resolve({ summary: 'stale success' });
      await expect(a.done).resolves.toBeNull();
    });
    b.result.resolve({ summary: 'owner' });

    await expect(b.done).resolves.toMatchObject({ resultSummary: 'owner' });
    expect(a.notify).not.toHaveBeenCalled();
  });

  it('keeps an executor stalled after its claim out of the next attempt', async () => {
    let successor: Attempt | undefined;
    const a = await start(async () => {
      await loseLease();
      successor = await start();
    });
    const b = successor!;

    a.result.resolve({ summary: 'stale success' });
    await expect(a.done).resolves.toBeNull();
    b.result.resolve({ summary: 'owner' });

    await expect(b.done).resolves.toMatchObject({ resultSummary: 'owner' });
    expect(a.notify).not.toHaveBeenCalled();
  });

  it('records a missing-record error thrown by the task itself', async () => {
    const only = await start();
    only.result.reject(
      new Prisma.PrismaClientKnownRequestError('No record found', {
        code: 'P2025',
        clientVersion: 'test',
      }),
    );

    await expect(only.done).resolves.toMatchObject({ status: 'FAILED' });
    expect(only.notify).toHaveBeenCalledTimes(1);
  });

  it('continues a run left RUNNING by a crashed executor', async () => {
    const crashed = await db.scheduledTaskRun.create({
      data: {
        taskKey,
        workspaceId,
        scheduledTaskConfigId: configId,
        scheduledFor,
        trigger: 'SCHEDULE',
      },
    });

    const next = await start();
    next.result.resolve({ summary: 'recovered' });

    await expect(next.done).resolves.toMatchObject({
      id: crashed.id,
      status: 'SUCCESS',
    });
    expect(next.notify).toHaveBeenCalledTimes(1);
    expect((await readConfig()).scheduledClaimOwner).toBeNull();
  });
});
