import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { AccountsService } from './accounts.service';

const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Account balances (PostgreSQL)', () => {
  const marker = `ZZ-341-${new Date().toISOString().slice(0, 10)}-${randomUUID()}`;
  const client = () =>
    new PrismaClient({
      adapter: new PrismaPg({ connectionString, max: 1 }),
      log: [{ emit: 'event', level: 'query' }],
    });
  let reader: ReturnType<typeof client>;
  let writer: ReturnType<typeof client>;
  let workspaceId: string;
  let rateQueries = 0;

  beforeAll(() => {
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(
        new URL(connectionString!).hostname,
      )
    ) {
      throw new Error('Requires an explicitly configured localhost database');
    }
    reader = client();
    writer = client();
    reader.$on('query', ({ query }) => {
      if (query.includes('"ExchangeRate"')) rateQueries++;
    });
  });
  beforeEach(async () => {
    workspaceId = (
      await writer.workspace.create({
        data: {
          name: marker,
          primaryCurrency: 'PLN',
          secondaryCurrency: 'EUR',
        },
      })
    ).id;
    rateQueries = 0;
  });
  afterEach(async () => {
    if (!workspaceId) return;
    await writer.transfer.deleteMany({ where: { workspaceId } });
    await writer.transaction.deleteMany({ where: { workspaceId } });
    await writer.account.deleteMany({ where: { workspaceId } });
    await writer.workspace.delete({ where: { id: workspaceId } });
    await writer.exchangeRate.deleteMany({ where: { source: marker } });
  });
  afterAll(async () => {
    await Promise.all([reader?.$disconnect(), writer?.$disconnect()]);
  });

  const service = (db: unknown) =>
    new AccountsService(
      db as never,
      {} as never,
      new CurrencyConversionService(
        reader as never,
        { ensureCurrentRates: jest.fn().mockResolvedValue(undefined) } as never,
      ),
      {} as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId }),
        can: jest.fn().mockResolvedValue(false),
      } as never,
    );
  const accounts = (count: number, currency = 'USD', initialBalance = 100) =>
    writer.account.createManyAndReturn({
      data: Array.from({ length: count }, (_, i) => ({
        workspaceId,
        name: `${marker}-${currency}-${i}`,
        currency,
        initialBalance,
      })),
    });

  it('keeps the USD total when a transfer commits between the two transfer sums', async () => {
    const [a, b] = await accounts(2);
    let transferId: string | undefined;
    let release!: () => void;
    const committed = new Promise<void>((resolve) => {
      release = resolve;
    });
    const db = reader.$extends({
      query: {
        transfer: {
          async groupBy({ args, query }) {
            // Hold the incoming sum even if the reads are started in parallel.
            if (args.by.includes('toAccountId')) await committed;
            const rows = await query(args);
            if (args.by.includes('fromAccountId')) {
              transferId = (
                await writer.transfer.create({
                  data: {
                    workspaceId,
                    fromAccountId: a.id,
                    toAccountId: b.id,
                    fromAmount: 7,
                    fromCurrency: 'USD',
                    toAmount: 7,
                    toCurrency: 'USD',
                    date: new Date(),
                  },
                })
              ).id;
              release();
            }
            return rows;
          },
        },
      },
    });
    const totals = await service(db).balances(marker, {});
    expect(transferId).toBeDefined();
    expect(totals).toEqual([{ currency: 'USD', balance: 200 }]);
  });

  it('shows exactly zero for income 0.3, expense 0.2 and transfer 0.1 out', async () => {
    const [a, b] = await accounts(2, 'USD', 0);
    const row = (type: 'income' | 'expense', amount: string) => ({
      workspaceId, accountId: a.id, type, amount, currency: 'USD',
      amountInPrimaryCurrency: amount, exchangeRateToPrimary: 1,
      category: marker, date: new Date(),
    });
    await writer.transaction.createMany({
      data: [row('income', '0.3'), row('expense', '0.2')],
    });
    await writer.transfer.create({
      data: {
        workspaceId, fromAccountId: a.id, toAccountId: b.id, fromAmount: '0.1',
        fromCurrency: 'USD', toAmount: '0.1', toCurrency: 'USD', date: new Date(),
      },
    });
    const { items } = await service(reader).findAll(marker);
    const card = items.find(({ id }) => id === a.id)!;
    expect(card.balance).toBe(0);
    expect(card.transactionStats.delta).toBe(0);
    const totals = await service(reader).balances(marker, {});
    expect(totals).toEqual([{ currency: 'USD', balance: 0.1 }]);
  });

  it('skips the rate query for zero balances', async () => {
    await accounts(1, 'USD', 0);
    const page = await service(reader).findAll(marker);
    expect(page.items[0].convertedBalance).toBe(0);
    expect(rateQueries).toBe(0);
  });

  it.each([0, 1, 20])('counts rate SQL for %i USD accounts', async (count) => {
    if (count) await accounts(count);
    await writer.exchangeRate.create({
      data: {
        baseCurrency: 'USD',
        targetCurrency: 'PLN',
        rate: 4,
        date: new Date(),
        source: marker,
      },
    });
    const page = await service(reader).findAll(marker, { pageSize: 20 });
    expect(page.items.map((item) => item.convertedBalance)).toEqual(
      Array(count).fill(400),
    );
    expect(rateQueries).toBe(count ? 1 : 0);
  });

  it('uses the secondary currency and reports missing rates from the same snapshot', async () => {
    await accounts(1, 'PLN');
    await accounts(1, 'ZZZ');
    await writer.exchangeRate.create({
      data: {
        baseCurrency: 'EUR',
        targetCurrency: 'PLN',
        rate: 5,
        date: new Date(),
        source: marker,
      },
    });
    const { items } = await service(reader).findAll(marker);
    expect(items.find((item) => item.currency === 'PLN')).toMatchObject({
      convertedCurrency: 'EUR',
      convertedBalance: 20,
    });
    expect(
      items.find((item) => item.currency === 'ZZZ')?.convertedBalance,
    ).toBeNull();
    expect(rateQueries).toBe(1);
  });
});
