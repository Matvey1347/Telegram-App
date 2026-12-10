import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { ScheduledTasksService } from './scheduled-tasks.service';

// Explicit opt-in only: the publication scheduler's disposable localhost DB.
const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

const waitFor = async (condition: () => boolean, timeoutMs = 5_000) => {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('condition not reached');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

integration('Scheduler startup with real PostgreSQL', () => {
  let db: PrismaClient; // the scheduler's own small pool
  let admin: PrismaClient;
  let blocker: PrismaClient;
  let publicationKey: string;
  let workspaceIds: string[];

  beforeAll(async () => {
    const target = new URL(connectionString!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
      !['postgresql:', 'postgres:'].includes(target.protocol)
    ) {
      throw new Error(
        'Scheduler PostgreSQL tests require an explicitly configured localhost database',
      );
    }
    const client = (max?: number) =>
      new PrismaClient({
        adapter: new PrismaPg({ connectionString: connectionString!, max }),
      });
    [db, admin, blocker] = [client(4), client(), client()];
    await Promise.all([db, admin, blocker].map((c) => c.$connect()));
  });

  beforeEach(async () => {
    publicationKey = `publication.${randomUUID()}`;
    // More workspaces to recover than the scheduler pool has connections.
    workspaceIds = [];
    for (let index = 0; index < 8; index += 1) {
      const { id } = await admin.workspace.create({
        data: { name: `Startup fixture ${publicationKey} ${index}` },
      });
      workspaceIds.push(id);
      await admin.scheduledTaskConfig.create({
        data: {
          workspaceId: id,
          taskKey: 'telegram.channels.full_sync',
          scope: 'WORKSPACE_OPERATION',
          lockKey: `telegram.channels.full_sync:workspace:${id}`,
          enabled: false,
          schedule: { frequency: 'DAILY', time: '00:00', timezone: 'UTC' },
        },
      });
    }
    await admin.scheduledTaskConfig.create({
      data: {
        taskKey: publicationKey,
        scope: 'SYSTEM_MAINTENANCE',
        lockKey: `${publicationKey}:system`,
        schedule: {
          frequency: 'INTERVAL',
          intervalMinutes: 60,
          timezone: 'UTC',
        },
        // Due shortly after startup, once recovery is already running.
        nextScheduledRunAt: new Date(Date.now() + 500),
      },
    });
  });

  afterEach(async () => {
    await admin.scheduledTaskConfig.deleteMany({
      where: {
        OR: [
          { taskKey: publicationKey },
          { workspaceId: { in: workspaceIds } },
        ],
      },
    });
    await admin.workspace.deleteMany({ where: { id: { in: workspaceIds } } });
  });

  afterAll(async () => {
    await Promise.all([db, admin, blocker].map((c) => c?.$disconnect()));
  });

  /** Recovery reads TelegramChannel; another session holds it locked. */
  async function lockChannels() {
    let release = () => undefined as void;
    let locked = () => undefined as void;
    const ready = new Promise<void>((resolve) => (locked = resolve));
    const transaction = blocker.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe(
          'LOCK TABLE "TelegramChannel" IN ACCESS EXCLUSIVE MODE',
        );
        locked();
        await new Promise<void>((resolve) => (release = resolve));
      },
      { timeout: 30_000 },
    );
    await ready;
    return () => {
      release();
      return transaction;
    };
  }

  async function start() {
    const publication = {
      key: publicationKey,
      name: 'Publication',
      description: 'Due publication',
      scope: 'SYSTEM_MAINTENANCE' as const,
      defaultSchedule: {
        frequency: 'INTERVAL' as const,
        intervalMinutes: 60,
        timezone: 'UTC',
      },
      scheduleEditable: false,
      supportedFrequencies: ['INTERVAL' as const],
      notificationSupported: false,
      execute: jest.fn(),
    };
    const runner = {
      executeScheduledOccurrence: jest.fn(async () => {
        await admin.scheduledTaskConfig.update({
          where: { lockKey: `${publicationKey}:system` },
          data: { nextScheduledRunAt: new Date(Date.now() + 3_600_000) },
        });
        return null;
      }),
    };
    const service = new ScheduledTasksService(
      db as never,
      {
        definitions: () => [publication],
        get: (key: string) => (key === publicationKey ? publication : null),
      } as never,
      runner as never,
      { nextDueAt: () => Promise.resolve(undefined) } as never,
    );
    service.startupStepLimitMs = 200;
    const internals = service as unknown as {
      logger: { warn: (message: string) => void; log: () => void };
      wakeTimer: { scheduleNext: () => Promise<void> };
    };
    const warn = jest
      .spyOn(internals.logger, 'warn')
      .mockImplementation(() => undefined);
    jest.spyOn(internals.logger, 'log').mockImplementation(() => undefined);
    const rearm = jest.spyOn(internals.wakeTimer, 'scheduleNext');
    await service.onModuleInit();
    return { service, runner, warn, rearm };
  }

  const blockedRecoveryQueries = async () =>
    Number(
      (
        await admin.$queryRaw<Array<{ count: bigint }>>`
          SELECT count(*) AS count FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'`
      )[0].count,
    );

  it('dispatches publication while recovery is blocked and re-arms after a late failure', async () => {
    const release = await lockChannels();
    const { service, runner, warn, rearm } = await start();
    try {
      await waitFor(
        () => runner.executeScheduledOccurrence.mock.calls.length > 0,
      );
      // Recovery waits on the lock with one connection; the pool still serves.
      expect(await blockedRecoveryQueries()).toBe(1);
      await expect(db.$queryRaw`SELECT 1 AS ok`).resolves.toEqual([{ ok: 1 }]);

      const rearmsBefore = rearm.mock.calls.length;
      await admin.$executeRaw`
        SELECT pg_cancel_backend(pid) FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'`;
      const lateFailure = () =>
        warn.mock.calls.filter(([message]) =>
          message.startsWith(
            'Startup automatic task recovery failed after its time limit',
          ),
        );
      await waitFor(() => lateFailure().length > 0);
      await waitFor(() => rearm.mock.calls.length > rearmsBefore);
      expect(lateFailure()).toHaveLength(1);
    } finally {
      service.onApplicationShutdown();
      await release();
    }
  });

  it('re-arms once recovery finishes after its time limit', async () => {
    const release = await lockChannels();
    const { service, runner, rearm } = await start();
    try {
      await waitFor(
        () => runner.executeScheduledOccurrence.mock.calls.length > 0,
      );
      const rearmsBefore = rearm.mock.calls.length;
      await release();
      await waitFor(() => rearm.mock.calls.length > rearmsBefore);
      expect(await blockedRecoveryQueries()).toBe(0);
    } finally {
      service.onApplicationShutdown();
    }
  });
});
