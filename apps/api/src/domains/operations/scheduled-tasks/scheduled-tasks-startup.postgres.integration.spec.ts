import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { ScheduledTasksService } from './scheduled-tasks.service';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';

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
  let postId: string | undefined;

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

  /** Another session holds a lock until released. */
  async function hold(statement: string) {
    let release = () => undefined as void;
    let locked = () => undefined as void;
    const ready = new Promise<void>((resolve) => (locked = resolve));
    const transaction = blocker.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe(statement);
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
  /** Recovery reads TelegramChannel; another session holds it locked. */
  const lockChannels = () =>
    hold('LOCK TABLE "TelegramChannel" IN ACCESS EXCLUSIVE MODE');

  async function start(
    options: {
      dueDriven?: boolean;
      key?: string;
      defaults?: 'fail' | 'hang';
      stepLimitMs?: number;
    } = {},
  ) {
    const key = options.key ?? publicationKey;
    const publication = {
      key,
      dueDriven: options.dueDriven ?? false,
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
        if (postId) {
          await admin.telegramManagedPost.updateMany({
            where: { id: postId },
            data: { status: 'PUBLISHED' },
          });
        }
        await admin.scheduledTaskConfig.updateMany({
          where: { lockKey: `${key}:system` },
          data: { nextScheduledRunAt: new Date(Date.now() + 3_600_000) },
        });
        return null;
      }),
    };
    const service = new ScheduledTasksService(
      db as never,
      {
        definitions: () => [publication],
        get: (taskKey: string) => (taskKey === key ? publication : null),
      } as never,
      runner as never,
      { nextDueAt: () => Promise.resolve(undefined) } as never,
    );
    service.startupStepLimitMs = options.stepLimitMs ?? 200;
    const internals = service as unknown as {
      logger: { warn: (message: string) => void; log: () => void };
      wakeTimer: { scheduleNext: () => Promise<void> };
    };
    const warn = jest
      .spyOn(internals.logger, 'warn')
      .mockImplementation(() => undefined);
    jest.spyOn(internals.logger, 'log').mockImplementation(() => undefined);
    const rearm = jest.spyOn(internals.wakeTimer, 'scheduleNext');
    if (options.defaults) {
      jest
        .spyOn(
          service as unknown as {
            materializeSystemDefaults: () => Promise<void>;
          },
          'materializeSystemDefaults',
        )
        .mockImplementation(() =>
          options.defaults === 'fail'
            ? Promise.reject(new Error('system defaults failed'))
            : new Promise(() => {}),
        );
    }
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

  it('re-enables auto-disarmed tasks one row at a time while publication proceeds', async () => {
    const workspaceId = workspaceIds[0];
    await admin.telegramChannel.create({
      data: { workspaceId, title: 'Eligible startup channel' },
    });
    for (const taskKey of [
      'telegram.post_metrics.sync',
      'telegram.broadcast_stats.sync',
      'telegram.daily_analytics.sync',
    ]) {
      await admin.scheduledTaskConfig.create({
        data: {
          workspaceId,
          taskKey,
          scope: 'WORKSPACE_OPERATION',
          lockKey: `${taskKey}:workspace:${workspaceId}`,
          enabled: false,
          schedule: { frequency: 'DAILY', time: '00:00', timezone: 'UTC' },
        },
      });
    }
    await admin.scheduledTaskConfig.updateMany({
      where: { workspaceId },
      data: { autoDisarmed: true },
    });
    // Another session holds the four rows recovery wants to re-enable.
    const release = await hold(
      `SELECT id FROM "ScheduledTaskConfig" WHERE "workspaceId" = '${workspaceId}' FOR UPDATE`,
    );
    const { service, runner } = await start();
    try {
      await waitFor(
        () => runner.executeScheduledOccurrence.mock.calls.length > 0,
      );
      expect(await blockedRecoveryQueries()).toBe(1);
    } finally {
      service.onApplicationShutdown();
      await release();
      await admin.telegramChannel.deleteMany({ where: { workspaceId } });
    }
  });

  describe('publication deadline bootstrap', () => {
    const key = 'telegram.managed_posts.publish_due';
    const lockKey = `${key}:system`;
    let saved: Awaited<
      ReturnType<typeof admin.scheduledTaskConfig.findUnique>
    > = null;
    let userId: string;

    beforeAll(async () => {
      saved = await admin.scheduledTaskConfig.findUnique({
        where: { lockKey },
      });
    });

    beforeEach(async () => {
      const workspaceId = workspaceIds[0];
      userId = (
        await admin.user.create({
          data: {
            email: `startup-${publicationKey}@example.invalid`,
            name: 'Startup fixture',
            passwordHash: 'unusable-test-fixture',
          },
        })
      ).id;
      const member = await admin.workspaceMember.create({
        data: { workspaceId, userId, role: 'admin' },
      });
      const channel = await admin.telegramChannel.create({
        data: {
          workspaceId,
          title: 'Startup publication channel',
          autoSyncEnabled: false,
          assignedMemberId: member.id,
        },
      });
      postId = (
        await admin.telegramManagedPost.create({
          data: {
            workspaceId,
            telegramChannelId: channel.id,
            assignedMemberId: member.id,
            title: 'Overdue startup publication',
            text: 'Integration fixture only',
            status: 'SCHEDULED',
            scheduleMode: 'LOCAL',
            scheduledAt: new Date(Date.now() - 60_000),
          },
        })
      ).id;
      await admin.scheduledTaskConfig.deleteMany({ where: { lockKey } });
    });

    afterEach(async () => {
      await admin.telegramManagedPost.deleteMany({ where: { id: postId } });
      postId = undefined;
      await admin.telegramChannel.deleteMany({
        where: { workspaceId: workspaceIds[0] },
      });
      await admin.workspaceMember.deleteMany({ where: { userId } });
      await admin.user.deleteMany({ where: { id: userId } });
      await admin.scheduledTaskConfig.deleteMany({ where: { lockKey } });
    });

    afterAll(async () => {
      if (saved)
        await admin.scheduledTaskConfig.create({ data: saved as never });
    });

    const createConfig = () =>
      admin.scheduledTaskConfig.create({
        data: {
          taskKey: key,
          scope: 'SYSTEM_MAINTENANCE',
          lockKey,
          schedule: {
            frequency: 'INTERVAL',
            intervalMinutes: 60,
            timezone: 'UTC',
          },
          nextScheduledRunAt: null,
        },
      });

    it('wakes for an overdue LOCAL post when the config has no next run', async () => {
      await createConfig();
      const { service, runner } = await start({ key, dueDriven: true });
      try {
        await waitFor(
          () => runner.executeScheduledOccurrence.mock.calls.length > 0,
        );
      } finally {
        service.onApplicationShutdown();
      }
    });

    it('wakes for an overdue LOCAL post when system defaults fail', async () => {
      await createConfig();
      const { service, runner, warn } = await start({
        key,
        dueDriven: true,
        defaults: 'fail',
      });
      try {
        await waitFor(
          () => runner.executeScheduledOccurrence.mock.calls.length > 0,
        );
        await waitFor(() =>
          warn.mock.calls.some(([message]) =>
            message.startsWith('Startup system task defaults failed'),
          ),
        );
      } finally {
        service.onApplicationShutdown();
      }
    });

    it('wakes for an overdue LOCAL post while system defaults are stalled', async () => {
      await createConfig();
      // The production step limit: publication must not wait for it.
      const { service, runner } = await start({
        key,
        dueDriven: true,
        defaults: 'hang',
        stepLimitMs: 60_000,
      });
      try {
        await waitFor(
          () => runner.executeScheduledOccurrence.mock.calls.length > 0,
        );
      } finally {
        service.onApplicationShutdown();
      }
    });

    it('recreates a missing config from the due posts, also on a due-work signal', async () => {
      // No config, defaults broken, and the post becomes due only later.
      await admin.telegramManagedPost.update({
        where: { id: postId },
        data: { scheduledAt: new Date(Date.now() + 3_600_000) },
      });
      const { service, runner } = await start({
        key,
        dueDriven: true,
        defaults: 'fail',
      });
      try {
        await waitFor(() => false, 300).catch(() => undefined);
        await admin.scheduledTaskConfig.deleteMany({ where: { lockKey } });
        await admin.telegramManagedPost.update({
          where: { id: postId },
          data: { scheduledAt: new Date(Date.now() - 1_000) },
        });
        notifyScheduledTaskDueWorkChanged(key);
        await waitFor(
          () => runner.executeScheduledOccurrence.mock.calls.length > 0,
        );
        expect(
          await admin.scheduledTaskConfig.count({ where: { lockKey } }),
        ).toBe(1);
      } finally {
        service.onApplicationShutdown();
      }
    });
  });
});
