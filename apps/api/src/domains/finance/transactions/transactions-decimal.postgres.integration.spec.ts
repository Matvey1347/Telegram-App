import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import { TransactionsService } from './transactions.service';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Transaction equivalent (PostgreSQL)', () => {
  const marker = `ZZ-341-${new Date().toISOString().slice(0, 10)}-${randomUUID()}`;
  let db: PrismaClient;
  let workspaceId: string;
  let userId: string | undefined;

  beforeAll(() => {
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(
        new URL(connectionString!).hostname,
      )
    ) {
      throw new Error('Requires an explicitly configured localhost database');
    }
    db = testPrismaClient({
      adapter: new PrismaPg({ connectionString, max: 2 }),
    });
  });
  afterEach(async () => {
    if (!workspaceId) return;
    await db.transaction.deleteMany({ where: { workspaceId } });
    await db.account.deleteMany({ where: { workspaceId } });
    await db.workspace.delete({ where: { id: workspaceId } });
    if (userId) await db.user.delete({ where: { id: userId } });
  });
  afterAll(async () => {
    await db?.$disconnect();
  });

  it('stores 0.1 at rate 0.2 as exactly 0.02', async () => {
    workspaceId = (
      await db.workspace.create({
        data: {
          name: marker,
          primaryCurrency: 'UAH',
          secondaryCurrency: 'USD',
        },
      })
    ).id;
    userId = (
      await db.user.create({
        data: {
          email: `${marker}@example.invalid`,
          passwordHash: 'x',
          name: marker,
        },
      })
    ).id;
    const account = await db.account.create({
      data: { workspaceId, name: marker, currency: 'USD', initialBalance: 0 },
    });
    const category = await db.transactionCategory.create({
      data: { workspaceId, name: marker, type: 'income' },
    });
    const service = new TransactionsService(
      db as never,
      {
        resolveAssignedMemberId: jest
          .fn()
          .mockResolvedValue({ workspaceId, assignedMemberId: null }),
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue(workspaceId),
      } as never,
      {} as never,
      { ensureSystemCategories: jest.fn() } as never,
    );
    const created = await service.create(userId, {
      accountId: account.id,
      type: 'income',
      amount: 0.1,
      categoryId: category.id,
      date: new Date().toISOString(),
      exchangeRateToPrimary: 0.2,
    });
    const [row] = await db.$queryRaw<{ equivalent: boolean }[]>`
      SELECT ("amountInPrimaryCurrency" = 0.02) AS equivalent
      FROM "Transaction" WHERE id = ${(created as { id: string }).id}`;
    expect(row.equivalent).toBe(true);
  });
});
