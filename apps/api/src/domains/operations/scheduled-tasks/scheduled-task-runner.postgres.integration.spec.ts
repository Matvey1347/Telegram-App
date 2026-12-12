import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { ScheduledTaskLockService } from './scheduled-task-lock.service';
import { ScheduledTaskRunnerService } from './scheduled-task-runner.service';
import type { ScheduledTaskDefinition } from './scheduled-task.types';

const databaseUrl = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = databaseUrl ? describe : describe.skip;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function waitForExecution(entered: Promise<void>, run: Promise<unknown>) {
  return Promise.race([
    entered,
    run.then(() => {
      throw new Error('Scheduler returned before starting the fixture');
    }),
  ]);
}

integration('Scheduled task attempt fencing in PostgreSQL', () => {
  let db: PrismaClient;
  let second: PrismaClient;
  const keys: string[] = [];

  beforeAll(() => {
    const url = new URL(databaseUrl!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      !['postgres:', 'postgresql:'].includes(url.protocol)
    ) {
      throw new Error(
        'Scheduled task fencing tests require an isolated localhost DB',
      );
    }
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
    second = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
  });

  afterEach(async () => {
    const taskKey = { in: keys.splice(0) };
    await db.$transaction([
      db.scheduledTaskRun.deleteMany({ where: { taskKey } }),
      db.scheduledTaskConfig.deleteMany({ where: { taskKey } }),
      db.scheduledTaskLease.deleteMany({ where: { taskKey } }),
    ]);
  });

  afterAll(async () => {
    await Promise.all([db?.$disconnect(), second?.$disconnect()]);
  });

  async function fixture() {
    const key = `scheduler-fence-qa:${randomUUID()}`;
    keys.push(key);
    const definition = {
      key,
      name: 'Fencing test',
      description: 'Synthetic due task',
      scope: 'SYSTEM_MAINTENANCE',
      defaultSchedule: {
        frequency: 'INTERVAL',
        intervalMinutes: 30,
        timezone: 'UTC',
      },
      scheduleEditable: true,
      supportedFrequencies: ['INTERVAL'],
      notificationSupported: true,
      dueDriven: true,
      execute: jest.fn<
        ReturnType<ScheduledTaskDefinition['execute']>,
        Parameters<ScheduledTaskDefinition['execute']>
      >(),
    } satisfies ScheduledTaskDefinition;
    const config = await db.scheduledTaskConfig.create({
      data: {
        taskKey: key,
        lockKey: key,
        scope: definition.scope,
        schedule: definition.defaultSchedule,
        notifyOnSuccess: true,
        notifyOnFailure: true,
        nextScheduledRunAt: new Date(Date.now() - 60_000),
      },
    });
    const notify = jest.fn().mockResolvedValue(undefined);
    const locks = new ScheduledTaskLockService(db as never);
    const runner = new ScheduledTaskRunnerService(db as never, locks, {
      notify,
    } as never);
    const successor = new ScheduledTaskRunnerService(
      second as never,
      new ScheduledTaskLockService(second as never),
      { notify } as never,
    );
    return { definition, config, notify, locks, runner, successor };
  }

  async function expire(config: Awaited<ReturnType<typeof fixture>>['config']) {
    const inPast = new Date(Date.now() - 60_000);
    const [, expired] = await second.$transaction([
      second.scheduledTaskLease.update({
        where: { lockKey: config.lockKey },
        data: { expiresAt: inPast },
      }),
      second.scheduledTaskConfig.update({
        where: { id: config.id },
        data: { scheduledClaimExpiresAt: inPast },
      }),
    ]);
    return expired;
  }

  it.each(['same runner', 'separate runner'] as const)(
    'fences stale completion and release after a takeover by the %s',
    async (takeover) => {
      const { config, definition, runner, successor, notify, locks } =
        await fixture();
      const firstEntered = deferred<void>();
      const firstResult = deferred<{ summary: string }>();
      const secondEntered = deferred<void>();
      const secondResult = deferred<{ summary: string }>();
      definition.execute
        .mockImplementationOnce(async () => {
          firstEntered.resolve(undefined);
          return firstResult.promise;
        })
        .mockImplementationOnce(async () => {
          secondEntered.resolve(undefined);
          return secondResult.promise;
        });
      const first = runner.executeScheduledOccurrence(definition, config);
      await waitForExecution(firstEntered.promise, first);
      const old = await second.scheduledTaskLease.findUniqueOrThrow({
        where: { lockKey: config.lockKey },
      });
      const expired = await expire(config);
      await expect(locks.renew(config.lockKey, old.ownerId)).resolves.toEqual({
        count: 0,
      });
      const next = (
        takeover === 'same runner' ? runner : successor
      ).executeScheduledOccurrence(definition, expired);
      await waitForExecution(secondEntered.promise, next);
      const current = await db.scheduledTaskLease.findUniqueOrThrow({
        where: { lockKey: config.lockKey },
      });
      expect(current.ownerId).not.toBe(old.ownerId);

      firstResult.resolve({ summary: 'expired owner' });
      await expect(first).resolves.toBeNull();
      expect(notify).not.toHaveBeenCalled();
      const active = await db.scheduledTaskLease.findUniqueOrThrow({
        where: { lockKey: config.lockKey },
      });
      expect(active.ownerId).toBe(current.ownerId);
      expect(
        await db.scheduledTaskRun.findFirst({
          where: { taskKey: config.taskKey },
        }),
      ).toMatchObject({ status: 'RUNNING', resultSummary: null });

      secondResult.resolve({ summary: 'current owner' });
      await expect(next).resolves.toMatchObject({
        status: 'SUCCESS',
        resultSummary: 'current owner',
      });
      expect(
        await db.scheduledTaskRun.count({ where: { taskKey: config.taskKey } }),
      ).toBe(1);
      expect(
        await db.scheduledTaskConfig.findUnique({ where: { id: config.id } }),
      ).toMatchObject({ nextScheduledRunAt: null, scheduledClaimOwner: null });
      expect(notify).toHaveBeenCalledTimes(1);
      expect(notify).toHaveBeenCalledWith(
        expect.objectContaining({ resultSummary: 'current owner' }),
      );
    },
  );

  it('refuses late manual completion even when no worker took over', async () => {
    const { config, definition, runner, notify } = await fixture();
    definition.execute.mockImplementationOnce(async () => {
      await expire(config);
      return { summary: 'expired manual attempt' };
    });
    await expect(
      runner.executeManual(definition, config),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(
      await db.scheduledTaskRun.findFirst({
        where: { taskKey: config.taskKey },
      }),
    ).toMatchObject({ status: 'RUNNING', resultSummary: null });
    expect(notify).not.toHaveBeenCalled();
  });

  it('rolls back a terminal run when advancement writes no row', async () => {
    const { config, definition, notify } = await fixture();
    const client = db.$extends({
      query: {
        scheduledTaskConfig: {
          updateMany({ args, query }) {
            if (
              args.where?.id === config.id &&
              args.data.scheduledClaimOwner === null
            ) {
              return Promise.resolve({ count: 0 });
            }
            return query(args);
          },
        },
      },
    });
    const runner = new ScheduledTaskRunnerService(
      client as never,
      new ScheduledTaskLockService(client as never),
      { notify } as never,
    );
    definition.execute.mockResolvedValueOnce({ summary: 'must roll back' });

    await expect(
      runner.executeScheduledOccurrence(definition, config),
    ).rejects.toThrow('Scheduled occurrence claim was lost before completion');
    expect(
      await db.scheduledTaskRun.findFirst({
        where: { taskKey: config.taskKey },
      }),
    ).toMatchObject({
      status: 'RUNNING',
      resultSummary: null,
      finishedAt: null,
    });
    expect(
      await db.scheduledTaskConfig.findUnique({ where: { id: config.id } }),
    ).toMatchObject({
      nextScheduledRunAt: config.nextScheduledRunAt,
    });
    expect(notify).not.toHaveBeenCalled();
  });

  it('advances recovery of a previously committed terminal occurrence without executing again', async () => {
    const { config, definition, runner, notify } = await fixture();
    const existing = await db.scheduledTaskRun.create({
      data: {
        taskKey: config.taskKey,
        scheduledTaskConfigId: config.id,
        scheduledFor: config.nextScheduledRunAt,
        trigger: 'SCHEDULE',
        status: 'SUCCESS',
        resultSummary: 'recovered occurrence',
      },
    });
    await expect(
      runner.executeScheduledOccurrence(definition, config),
    ).resolves.toMatchObject({
      id: existing.id,
      resultSummary: existing.resultSummary,
    });
    expect(definition.execute).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(
      await db.scheduledTaskConfig.findUnique({ where: { id: config.id } }),
    ).toMatchObject({ nextScheduledRunAt: null, scheduledClaimOwner: null });
  });
  it('admits one owner across clients and uses database time despite host clock skew', async () => {
    const { config, locks } = await fixture();
    const secondLocks = new ScheduledTaskLockService(second as never);
    const ownerA = randomUUID();
    const ownerB = randomUUID();
    const params = {
      lockKey: config.lockKey,
      taskKey: config.taskKey,
      workspaceId: null,
      ttlMs: 90_000,
    };
    const hostClock = jest.spyOn(Date, 'now').mockReturnValue(0);
    try {
      const results = await Promise.all([
        locks.acquire({ ...params, ownerId: ownerA }),
        secondLocks.acquire({ ...params, ownerId: ownerB }),
      ]);
      expect(results.filter(Boolean)).toHaveLength(1);
      const winner = results[0] ? ownerA : ownerB;
      const loser = results[0] ? ownerB : ownerA;
      const [stored] = await db.$queryRaw<
        Array<{ ownerId: string; remainingMs: number }>
      >`
        SELECT "ownerId", extract(epoch FROM ("expiresAt" - (clock_timestamp() AT TIME ZONE 'UTC')))::float * 1000 AS "remainingMs"
        FROM "ScheduledTaskLease" WHERE "lockKey" = ${config.lockKey}
      `;
      expect(stored.ownerId).toBe(winner);
      expect(stored.remainingMs).toBeGreaterThan(85_000);
      expect(stored.remainingMs).toBeLessThanOrEqual(90_000);
      await expect(locks.renew(config.lockKey, loser, 90_000)).resolves.toEqual(
        { count: 0 },
      );
      await locks.release(config.lockKey, loser);
      await expect(
        locks.renew(config.lockKey, winner, 90_000),
      ).resolves.toEqual({ count: 1 });
      await locks.release(config.lockKey, winner);
      await expect(
        secondLocks.acquire({ ...params, ownerId: loser }),
      ).resolves.toBe(true);
    } finally {
      hostClock.mockRestore();
    }
  });

  it('does not renew a lease that expires while waiting for the row lock', async () => {
    const { config, locks } = await fixture();
    const ownerId = randomUUID();
    const held = deferred<void>();
    const unlock = deferred<void>();
    await locks.acquire({
      lockKey: config.lockKey,
      taskKey: config.taskKey,
      workspaceId: null,
      ownerId,
      ttlMs: 300,
    });
    const blocker = second.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "ScheduledTaskLease" WHERE "lockKey" = ${config.lockKey} FOR UPDATE`;
      held.resolve(undefined);
      await unlock.promise;
    });
    await held.promise;
    const renewing = locks.renew(config.lockKey, ownerId, 90_000);
    try {
      await new Promise((resolve) => setTimeout(resolve, 500));
    } finally {
      unlock.resolve(undefined);
      await blocker;
    }
    await expect(renewing).resolves.toEqual({ count: 0 });
    const row = await db.scheduledTaskLease.findUniqueOrThrow({
      where: { lockKey: config.lockKey },
    });
    expect(row.ownerId).toBe(ownerId);
  });
});
