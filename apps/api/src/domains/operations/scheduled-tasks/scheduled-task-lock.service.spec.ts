import type { Prisma } from '@prisma/client';
import { ScheduledTaskLockService } from './scheduled-task-lock.service';

const now = new Date('2026-08-19T08:00:00.000Z');

describe('ScheduledTaskLockService', () => {
  function setup(options: { affected?: number; expiresAt?: Date | null } = {}) {
    const tx = {
      $executeRaw: jest.fn<Promise<number>, [Prisma.Sql]>(() =>
        Promise.resolve(options.affected ?? 1),
      ),
      $queryRaw: jest.fn((query: TemplateStringsArray) => {
        return Promise.resolve(
          query.join('').includes('"ScheduledTaskLease"')
            ? options.expiresAt
              ? [{ expiresAt: options.expiresAt }]
              : []
            : [{ now }],
        );
      }),
      scheduledTaskLease: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const prisma = {
      ...tx,
      $transaction: jest.fn((work: (client: typeof tx) => Promise<unknown>) =>
        work(tx),
      ),
    };
    return {
      locks: new ScheduledTaskLockService(prisma as never),
      prisma,
    };
  }

  it('does not take over a live lease', async () => {
    const { locks, prisma } = setup({ affected: 0 });

    await expect(
      locks.acquire({
        lockKey: 'task:system',
        taskKey: 'task',
        workspaceId: null,
        ownerId: 'worker-2',
      }),
    ).resolves.toBe(false);
    expect(prisma.$executeRaw.mock.calls[0]?.[0].text).toContain(
      'WHERE "ScheduledTaskLease"."expiresAt" <= (clock_timestamp() AT TIME ZONE \'UTC\')',
    );
  });

  it('takes over a stale lease through one fenced update', async () => {
    const { locks, prisma } = setup();

    await expect(
      locks.acquire({
        lockKey: 'task:system',
        taskKey: 'task',
        workspaceId: null,
        ownerId: 'worker-2',
      }),
    ).resolves.toBe(true);
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
  });

  it('does not renew an expired lease even when the owner still matches', async () => {
    const { locks, prisma } = setup({ expiresAt: now });

    await expect(locks.renew('task:system', 'worker-2')).resolves.toEqual({
      count: 0,
    });
    expect(prisma.scheduledTaskLease.updateMany).not.toHaveBeenCalled();
  });

  it('renews a live lease using the database clock and supplied TTL', async () => {
    const { locks, prisma } = setup({ expiresAt: new Date(now.getTime() + 1) });

    await expect(
      locks.renew('task:system', 'worker-2', 90_000),
    ).resolves.toEqual({ count: 1 });
    expect(prisma.scheduledTaskLease.updateMany).toHaveBeenCalledWith({
      where: { lockKey: 'task:system', ownerId: 'worker-2' },
      data: { expiresAt: new Date(now.getTime() + 90_000) },
    });
  });

  it('releases only the specified owner', async () => {
    const { locks, prisma } = setup();

    await locks.release('task:system', 'worker-2');
    expect(prisma.scheduledTaskLease.deleteMany).toHaveBeenCalledWith({
      where: { lockKey: 'task:system', ownerId: 'worker-2' },
    });
  });
});
