import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import { AccountsService } from './accounts.service';
import { lockAccountCurrency } from './account-currency-lock';

// Explicit opt-in: a disposable localhost PostgreSQL only.
const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Account currency change vs movement history (PostgreSQL)', () => {
  let a: PrismaClient;
  let b: PrismaClient;
  let workspaceId: string;
  let userId: string;
  const marker = `ZZ-334-${randomUUID()}`;
  const client = () =>
    testPrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString!, max: 3 }),
    });

  const service = () =>
    new AccountsService(
      a as never,
      { resolveWorkspaceIdForUser: jest.fn(async () => workspaceId) } as never,
      {} as never,
      {} as never,
      { requireOwnOrAny: jest.fn() } as never,
    );
  const makeAccount = (currency = 'EUR', initialBalance = 0) =>
    a.account.create({
      data: { workspaceId, name: `${marker}-acc`, currency, initialBalance },
    });
  const income = (accountId: string, client_: PrismaClient = a) =>
    client_.transaction.create({
      data: {
        workspaceId,
        accountId,
        type: 'income',
        amount: 50,
        currency: 'EUR',
        amountInPrimaryCurrency: 50,
        exchangeRateToPrimary: 1,
        category: 'Test',
        date: new Date(),
      },
    });
  const currencyOf = async (id: string) =>
    (await a.account.findUniqueOrThrow({ where: { id } })).currency;

  beforeAll(async () => {
    const target = new URL(connectionString!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)) {
      throw new Error('Requires an explicitly configured localhost database');
    }
    [a, b] = [client(), client()];
    await Promise.all([a.$connect(), b.$connect()]);
  });
  beforeEach(async () => {
    workspaceId = (await a.workspace.create({ data: { name: marker } })).id;
    userId = (
      await a.user.create({
        data: {
          email: `${marker}@example.test`,
          passwordHash: 'x',
          name: 'zz',
        },
      })
    ).id;
  });
  afterEach(async () => {
    await a.transfer.deleteMany({ where: { workspaceId } });
    await a.transaction.deleteMany({ where: { workspaceId } });
    await a.workspace.delete({ where: { id: workspaceId } });
    await a.user.deleteMany({ where: { id: userId } });
  });
  afterAll(async () => {
    await Promise.all([a.$disconnect(), b.$disconnect()]);
  });

  it('allows changing the currency of an empty account', async () => {
    const acc = await makeAccount();
    await service().update(userId, acc.id, { currency: 'USD' });
    expect(await currencyOf(acc.id)).toBe('USD');
  });

  it('rejects the change after an ordinary income', async () => {
    const acc = await makeAccount();
    await income(acc.id);
    await expect(
      service().update(userId, acc.id, { currency: 'USD' }),
    ).rejects.toThrow('movement history');
    expect(await currencyOf(acc.id)).toBe('EUR');
  });

  it('rejects the change for a non-zero opening balance', async () => {
    const acc = await makeAccount('EUR', 10);
    await expect(
      service().update(userId, acc.id, { currency: 'USD' }),
    ).rejects.toThrow('movement history');
  });

  it('rejects the change for both sides of a transfer', async () => {
    const [from, to] = [await makeAccount(), await makeAccount()];
    await a.transfer.create({
      data: {
        workspaceId,
        fromAccountId: from.id,
        toAccountId: to.id,
        fromAmount: 5,
        fromCurrency: 'EUR',
        toAmount: 5,
        toCurrency: 'EUR',
        date: new Date(),
      },
    });
    for (const acc of [from, to]) {
      await expect(
        service().update(userId, acc.id, { currency: 'USD' }),
      ).rejects.toThrow('movement history');
      expect(await currencyOf(acc.id)).toBe('EUR');
    }
  });

  it('a concurrent credit cannot slip past a currency change', async () => {
    const acc = await makeAccount();
    // Connection B posts income: holds the row FOR SHARE (like the service) and
    // delays its commit until the currency change is waiting on the lock.
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let posted!: () => void;
    const postedP = new Promise<void>((r) => (posted = r));
    const credit = b.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "currency" FROM "Account" WHERE "id" = ${acc.id} FOR SHARE`;
      await income(acc.id, tx as never);
      posted();
      await gate;
    });
    await postedP;
    const change = service().update(userId, acc.id, { currency: 'USD' });
    const settled = jest.fn();
    void change.then(settled, settled);
    await new Promise((r) => setTimeout(r, 300));
    expect(settled).not.toHaveBeenCalled(); // blocked on the row lock
    release();
    await credit;
    await expect(change).rejects.toThrow('movement history');
    expect(await currencyOf(acc.id)).toBe('EUR');
  });

  it.each(['from', 'to'] as const)(
    'a concurrent transfer cannot slip past a currency change of its %s account',
    async (side) => {
      const [from, to] = [await makeAccount(), await makeAccount()];
      const target = side === 'from' ? from : to;
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      let posted!: () => void;
      const postedP = new Promise<void>((r) => (posted = r));
      const transfer = b.$transaction(async (tx) => {
        await lockAccountCurrency(tx, [from, to]);
        await tx.transfer.create({
          data: {
            workspaceId,
            fromAccountId: from.id,
            toAccountId: to.id,
            fromAmount: 5,
            fromCurrency: 'EUR',
            toAmount: 5,
            toCurrency: 'EUR',
            date: new Date(),
          },
        });
        posted();
        await gate;
      });
      await postedP;
      const change = service().update(userId, target.id, { currency: 'USD' });
      const settled = jest.fn();
      void change.then(settled, settled);
      await new Promise((r) => setTimeout(r, 300));
      expect(settled).not.toHaveBeenCalled();
      release();
      await transfer;
      await expect(change).rejects.toThrow('movement history');
      expect(await currencyOf(target.id)).toBe('EUR');
    },
  );

  it('a transfer that read the old currency fails after the change commits', async () => {
    const [from, to] = [await makeAccount(), await makeAccount()];
    const stale = { id: from.id, currency: 'EUR' };
    await service().update(userId, from.id, { currency: 'USD' });
    await expect(
      b.$transaction((tx) => lockAccountCurrency(tx, [stale, to])),
    ).rejects.toThrow('currency changed');
  });

  it('an explicit same-currency request on a stale read cannot bypass history', async () => {
    const acc = await makeAccount('EUR');
    const stale = await a.account.findUniqueOrThrow({ where: { id: acc.id } });
    await a.account.update({ where: { id: acc.id }, data: { currency: 'USD' } });
    await income(acc.id);
    const spy = jest
      .spyOn(a.account, 'findFirst')
      .mockResolvedValueOnce(stale as never);
    await expect(
      service().update(userId, acc.id, { currency: 'EUR' }),
    ).rejects.toThrow('movement history');
    spy.mockRestore();
    expect(await currencyOf(acc.id)).toBe('USD');
  });
});
