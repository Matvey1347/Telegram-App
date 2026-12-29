import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import { ScheduledTaskWakeTimer } from './scheduled-task-wake-timer';

// Explicit opt-in only: the publication scheduler's disposable localhost DB.
const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Scheduled task wake timer with real PostgreSQL', () => {
  let db: PrismaClient;
  let taskKey: string;
  const timers: ScheduledTaskWakeTimer[] = [];
  const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

  function timer(knownTaskKeys: () => string[]) {
    const onWake = jest.fn(() => Promise.resolve());
    const wake = new ScheduledTaskWakeTimer(
      db as never,
      onWake,
      () => undefined,
      () => [],
      knownTaskKeys,
    );
    timers.push(wake);
    return { wake, onWake };
  }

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
    db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    await db.$connect();
  });

  beforeEach(async () => {
    // A config left by a rolled-back build: enabled and long overdue.
    taskKey = `retired.task.${randomUUID()}`;
    await db.scheduledTaskConfig.create({
      data: {
        taskKey,
        scope: 'SYSTEM_MAINTENANCE',
        lockKey: `${taskKey}:system`,
        enabled: true,
        schedule: {
          frequency: 'INTERVAL',
          intervalMinutes: 60,
          timezone: 'UTC',
        },
        nextScheduledRunAt: new Date('2000-01-01T00:00:00.000Z'),
      },
    });
  });

  afterEach(async () => {
    timers.splice(0).forEach((wake) => wake.destroy());
    await db.scheduledTaskConfig.deleteMany({ where: { taskKey } });
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  it('never wakes for an overdue config whose key this build does not know', async () => {
    const { wake, onWake } = timer(() => [`known.task.${randomUUID()}`]);

    await wake.scheduleNext();
    await settle();

    expect(onWake).not.toHaveBeenCalled();
  });

  it('wakes immediately for the same overdue config when its key is known', async () => {
    const { wake, onWake } = timer(() => [taskKey]);

    await wake.scheduleNext();
    await settle();

    expect(onWake).toHaveBeenCalledTimes(1);
  });
});
