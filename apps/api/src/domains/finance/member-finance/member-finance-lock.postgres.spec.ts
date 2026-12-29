import { randomUUID } from 'node:crypto';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import { MemberFinanceService } from './member-finance.service';

const url = process.env.MEMBER_FINANCE_TEST_DATABASE_URL;

(url ? describe : describe.skip)('member finance PostgreSQL lock', () => {
  it('serializes commission operations in the same workspace', async () => {
    if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url!).hostname))
      throw new Error('Local test DB required');
    const db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: url! }),
    });
    const workspaceId = `test-${randomUUID()}`;
    const events: string[] = [];
    let release!: () => void;
    let entered!: () => void;
    let secondStarted!: (pid: number) => void;
    const hold = new Promise<void>((resolve) => (release = resolve));
    const firstEntered = new Promise<void>((resolve) => (entered = resolve));
    const secondPid = new Promise<number>(
      (resolve) => (secondStarted = resolve),
    );
    let count = 0;
    let transactions = 0;
    const reads = {
      assertPayable: async () => {
        const n = ++count;
        events.push(`enter-${n}`);
        if (n === 1) {
          entered();
          await hold;
        }
        events.push(`exit-${n}`);
      },
    };
    const prisma = {
      workspaceMember: {
        findFirst: () => Promise.resolve({ user: { name: 'Test' } }),
      },
      workspace: {
        findUniqueOrThrow: () => Promise.resolve({ primaryCurrency: 'UAH' }),
      },
      $transaction: (callback: (tx: unknown) => Promise<unknown>) =>
        db.$transaction(async (tx) => {
          const n = ++transactions;
          if (n === 2) {
            const [{ pid }] = await tx.$queryRaw<
              Array<{ pid: number }>
            >`SELECT pg_backend_pid() AS pid`;
            secondStarted(pid);
          }
          return callback(
            new Proxy(tx, {
              get(target, property, receiver) {
                if (property === 'investment')
                  return {
                    create: () => Promise.resolve({ id: 'test-investment' }),
                  };
                if (property === 'memberCompensationSettlement')
                  return {
                    create: () => Promise.resolve({ id: 'test-settlement' }),
                  };
                return Reflect.get(target, property, receiver) as unknown;
              },
            }),
          );
        }),
    };
    const service = new MemberFinanceService(
      prisma as never,
      {
        resolveWorkspaceMembershipForUser: () =>
          Promise.resolve({
            workspaceId,
            role: 'owner',
          }),
      } as never,
      {} as never,
      {} as never,
      reads as never,
    );
    const first = service.investCommission('owner', 'member', { amount: 10 });
    let second: Promise<unknown> | undefined;
    try {
      await Promise.race([firstEntered, first]);
      const [{ acquired }] = await db.$queryRaw<Array<{ acquired: boolean }>>`
        SELECT pg_try_advisory_xact_lock(hashtextextended(${`member-finance:${workspaceId}`}, 0)) AS acquired
      `;
      expect(acquired).toBe(false);
      second = service.investCommission('owner', 'member', {
        amount: 10,
      });
      const pid = await Promise.race([
        secondPid,
        second.then(() => {
          throw new Error('Second operation finished before waiting on lock');
        }),
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new Error('Second transaction timeout')),
            5000,
          ),
        ),
      ]);
      let waiting = false;
      for (let i = 0; i < 100 && !waiting; i++) {
        const [row] = await db.$queryRaw<Array<{ waiting: boolean }>>`
          SELECT EXISTS (SELECT 1 FROM pg_locks WHERE pid = ${pid} AND locktype = 'advisory' AND NOT granted) AS waiting
        `;
        waiting = row.waiting;
        if (!waiting) await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(waiting).toBe(true);
      release();
      await Promise.all([first, second]);
      expect(events).toEqual(['enter-1', 'exit-1', 'enter-2', 'exit-2']);
    } finally {
      release();
      await first.catch(() => undefined);
      await second?.catch(() => undefined);
      await db.$disconnect();
    }
  });

  it('acquires the shared transaction lock helper on real PostgreSQL', async () => {
    const db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: url! }),
    });
    try {
      await expect(
        db.$transaction((tx) =>
          acquirePostgresTransactionLock(tx, `crm:${randomUUID()}`),
        ),
      ).resolves.toBeUndefined();
    } finally {
      await db.$disconnect();
    }
  });
});
