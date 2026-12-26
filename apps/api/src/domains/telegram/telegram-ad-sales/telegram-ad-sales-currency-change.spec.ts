import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { changeSaleCurrency } from './telegram-ad-sales-currency-change';

const D = (value: number | string) => new Prisma.Decimal(value);
const paidAt = new Date('2026-12-01T10:00:00.000Z');
const RATES: Record<string, number> = { UAH: 0.025, USD: 1 };

/** A stateful stand-in for the six tables one currency change touches. */
function fixture() {
  const payment = (id: string, status = 'ACTIVE') => ({
    id,
    workspaceId: 'ws',
    telegramAdSaleId: 'sale',
    accountId: 'acc-uah',
    transactionId: `tx-${id}`,
    reversalTransactionId: null,
    amount: D(1000),
    currency: 'UAH',
    amountInPrimaryCurrency: D(25),
    exchangeRateToPrimary: D(0.025),
    paidAt,
    status,
    updatedAt: new Date('2026-12-01T10:00:00.000Z'),
  });
  const db = {
    sale: {
      id: 'sale',
      workspaceId: 'ws',
      settlementCurrency: 'UAH',
      expectedAccountId: null as string | null,
      advertiserId: null as string | null,
      sellerMemberId: null as string | null,
      sellerCommissionEnabled: false,
      sellerCommissionRate: D(0),
    },
    distributions: [] as { periodStart: Date; periodEnd: Date }[],
    settlements: [] as { workspaceMemberId: string }[],
    placements: [
      { id: 'pl-1', currency: 'UAH', agreedPrice: D(600) },
      { id: 'pl-2', currency: 'UAH', agreedPrice: D(400) },
    ],
    payments: [payment('pay-1')],
    allocations: [
      {
        id: 'al-1',
        workspaceId: 'ws',
        telegramAdSalePaymentId: 'pay-1',
        telegramAdSalePlacementId: 'pl-1',
        amount: D(600),
        currency: 'UAH',
        amountInPrimaryCurrency: D(15),
      },
      {
        id: 'al-2',
        workspaceId: 'ws',
        telegramAdSalePaymentId: 'pay-1',
        telegramAdSalePlacementId: 'pl-2',
        amount: D(400),
        currency: 'UAH',
        amountInPrimaryCurrency: D(10),
      },
    ],
    transactions: [
      {
        id: 'tx-pay-1',
        workspaceId: 'ws',
        accountId: 'acc-uah',
        type: 'income',
        deletedAt: null,
        amount: D(1000),
        currency: 'UAH',
        amountInPrimaryCurrency: D(25),
        exchangeRateToPrimary: D(0.025),
        date: paidAt,
      },
    ],
    accounts: [
      { id: 'acc-uah', workspaceId: 'ws', currency: 'UAH', isActive: true },
      { id: 'acc-usd', workspaceId: 'ws', currency: 'USD', isActive: true },
    ],
  };
  const order: string[] = [];
  const writes = jest.fn(() => void order.push('write'));
  const patch = <T extends { id: string }>(rows: T[]) => ({
    update: ({ where, data }: { where: { id: string }; data: object }) => {
      writes();
      return Promise.resolve(
        Object.assign(rows.find((row) => row.id === where.id)!, data),
      );
    },
  });
  const locks = jest.fn((sql: { values: unknown[] }) => {
    order.push(`lock ${String(sql.values[0])}`);
    return Promise.resolve(0);
  });
  const tables = {
    $executeRaw: locks,
    telegramAdSale: {
      findFirst: () =>
        Promise.resolve({
          ...db.sale,
          placements: db.placements.map((placement) => ({ ...placement })),
          payments: db.payments.map((row) => ({
            ...row,
            allocations: db.allocations
              .filter((item) => item.telegramAdSalePaymentId === row.id)
              .map((item) => ({ ...item })),
            account: db.accounts.find(
              (account) => account.id === row.accountId,
            )!,
            transaction:
              db.transactions.find((item) => item.id === row.transactionId) ??
              null,
            reversalTransaction: null,
          })),
        }),
      update: ({ data }: { data: object }) => {
        writes();
        return Promise.resolve(Object.assign(db.sale, data));
      },
    },
    telegramAdSalePlacement: {
      updateMany: ({ data }: { data: object }) => {
        writes();
        db.placements.forEach((placement) => Object.assign(placement, data));
        return Promise.resolve();
      },
    },
    telegramAdSalePayment: patch(db.payments),
    telegramAdSalePaymentAllocation: patch(db.allocations),
    transaction: patch(db.transactions),
    reinvestmentDistribution: {
      findFirst: ({
        where,
      }: {
        where: { periodStart: { lte: Date }; periodEnd: { gte: Date } };
      }) =>
        Promise.resolve(
          db.distributions.find(
            (row) =>
              row.periodStart <= where.periodStart.lte &&
              row.periodEnd >= where.periodEnd.gte,
          ) ?? null,
        ),
    },
    memberCompensationSettlement: {
      findFirst: ({ where }: { where: { workspaceMemberId: string } }) =>
        Promise.resolve(
          db.settlements.find(
            (row) => row.workspaceMemberId === where.workspaceMemberId,
          ) ?? null,
        ),
    },
    account: {
      findFirst: ({ where }: { where: { id: string; currency?: string } }) =>
        Promise.resolve(
          db.accounts.find(
            (account) =>
              account.id === where.id &&
              (!where.currency || account.currency === where.currency),
          ) ?? null,
        ),
    },
  };
  const client = {
    ...tables,
    $transaction: jest.fn<
      Promise<unknown>,
      [(tx: typeof tables) => unknown, unknown?]
    >((run) => Promise.resolve(run(tables))),
  };
  const operations = {
    prisma: client,
    workspace: () => Promise.resolve('ws'),
    getSale: jest.fn(() =>
      Promise.resolve({
        id: 'sale',
        settlementCurrency: db.sale.settlementCurrency,
      }),
    ),
    recalculateAdvertiserStats: jest.fn(),
    resolveRateToPrimary: jest.fn((_workspaceId: string, currency: string) =>
      Promise.resolve({ rate: RATES[currency] }),
    ),
  };
  const change = (
    dto = { currency: 'USD', accountId: 'acc-usd' } as {
      currency: string;
      accountId?: string;
    },
  ) => changeSaleCurrency(operations as never, 'user', 'sale', dto);
  return { db, client, tables, writes, order, operations, payment, change };
}

describe('changeSaleCurrency', () => {
  it('drops the expected account of an unpaid deal: it was in the old currency (#9888)', async () => {
    const { db, change } = fixture();
    Object.assign(db, { payments: [], allocations: [], transactions: [] });
    db.sale.expectedAccountId = 'acc-uah';
    await change({ currency: 'USD' });
    expect(db.sale).toMatchObject({
      settlementCurrency: 'USD',
      expectedAccountId: null,
    });
  });

  it('moves the deal, its placements, payment, allocations and ledger entry to the new currency without converting amounts', async () => {
    const { db, client, change } = fixture();

    await expect(change()).resolves.toEqual({
      id: 'sale',
      settlementCurrency: 'USD',
    });

    // One transaction owns the locks and the writes: no path releases the
    // locks while the change is still running.
    expect(client.$transaction.mock.calls.map((call) => call[1])).toEqual([
      { isolationLevel: 'Serializable', maxWait: 2_000, timeout: 20_000 },
    ]);
    const money = { ...db, accounts: undefined };
    expect(JSON.stringify(money)).not.toContain('UAH');
    expect(
      db.placements.map((placement) => placement.agreedPrice.toString()),
    ).toEqual(['600', '400']);
    expect(db.payments[0]).toMatchObject({
      accountId: 'acc-usd',
      currency: 'USD',
    });
    expect(db.transactions[0]).toMatchObject({
      accountId: 'acc-usd',
      currency: 'USD',
    });
    // Same number of units; only the primary-currency valuation follows the new currency's rate.
    for (const row of [db.payments[0], db.transactions[0]]) {
      expect(row.amount.toString()).toBe('1000');
      expect(row.amountInPrimaryCurrency.toString()).toBe('1000');
      expect(row.exchangeRateToPrimary.toString()).toBe('1');
    }
    expect(
      db.allocations.map((item) => [
        item.amount.toString(),
        item.amountInPrimaryCurrency.toString(),
      ]),
    ).toEqual([
      ['600', '600'],
      ['400', '400'],
    ]);
    expect(db.payments[0].updatedAt.getTime()).toBeGreaterThan(
      paidAt.getTime(),
    );
  });

  it('holds the member-finance and deal locks before it reads or writes, and re-values advertiser totals in the same transaction', async () => {
    const { db, tables, order, operations, change } = fixture();
    Object.assign(db.sale, { advertiserId: 'advertiser' });
    operations.recalculateAdvertiserStats.mockImplementation(() => {
      order.push('advertiser totals');
      return Promise.resolve();
    });

    await change();

    expect(order.slice(0, 3)).toEqual([
      'lock member-finance:ws',
      'lock ad-sale-currency:sale',
      'write',
    ]);
    expect(order.at(-1)).toBe('advertiser totals');
    // The transaction client is passed on, so the totals commit with the deal.
    expect(operations.recalculateAdvertiserStats.mock.calls).toEqual([
      ['ws', 'advertiser', tables],
    ]);
  });

  it('gives up without writing when the locks took too long to leave time for the change', async () => {
    const { client, writes, tables, change } = fixture();
    const now = jest.spyOn(Date, 'now');
    tables.$executeRaw.mockImplementationOnce(() => {
      now.mockReturnValue(Date.now() + 15_001);
      return Promise.resolve(0);
    });

    await expect(change()).rejects.toBeInstanceOf(ConflictException);

    now.mockRestore();
    expect(client.$transaction).toHaveBeenCalledTimes(1);
    expect(writes).not.toHaveBeenCalled();
  });

  it('refuses an account in another currency even for an unpaid deal', async () => {
    const { db, writes, change } = fixture();
    db.payments.length = 0;

    await expect(
      change({ currency: 'USD', accountId: 'acc-uah' }),
    ).rejects.toThrow(/account in USD/);

    expect(writes).not.toHaveBeenCalled();
  });

  it('writes nothing when the same change is requested again', async () => {
    const { db, writes, change } = fixture();
    await change();
    const after = JSON.stringify(db);
    const count = writes.mock.calls.length;

    await expect(change()).resolves.toEqual({
      id: 'sale',
      settlementCurrency: 'USD',
    });

    expect(writes).toHaveBeenCalledTimes(count);
    expect(JSON.stringify(db)).toBe(after);
  });

  it('changes an unpaid deal and its placements without an account', async () => {
    const { db, change } = fixture();
    db.payments.length = 0;

    await change({ currency: 'USD' });

    expect([
      db.sale.settlementCurrency,
      ...db.placements.map((placement) => placement.currency),
    ]).toEqual(['USD', 'USD', 'USD']);
  });

  it.each([
    [
      'several payments',
      (f: ReturnType<typeof fixture>) =>
        void f.db.payments.push(f.payment('pay-2')),
      /2 payments/,
    ],
    [
      'a refunded payment',
      (f: ReturnType<typeof fixture>) =>
        void f.db.payments.push(f.payment('pay-2', 'VOIDED')),
      /refunded/,
    ],
    [
      'a placement in a third currency',
      (f: ReturnType<typeof fixture>) =>
        void (f.db.placements[1].currency = 'EUR'),
      /mixes currencies/,
    ],
    [
      'a payment in a third currency',
      (f: ReturnType<typeof fixture>) =>
        void (f.db.payments[0].currency = 'EUR'),
      /mixes currencies/,
    ],
    [
      'a ledger entry that disagrees with the payment',
      (f: ReturnType<typeof fixture>) =>
        void (f.db.transactions[0].amount = D(900)),
      /inconsistent cash transaction/,
    ],
    [
      'a payment inside a period whose profit was already distributed',
      (f: ReturnType<typeof fixture>) =>
        void f.db.distributions.push({
          periodStart: new Date('2026-11-01T00:00:00.000Z'),
          periodEnd: new Date('2026-12-31T23:59:59.999Z'),
        }),
      /already distributed/,
    ],
    [
      'a seller whose commission was already settled',
      (f: ReturnType<typeof fixture>) => {
        Object.assign(f.db.sale, {
          sellerMemberId: 'member',
          sellerCommissionEnabled: true,
          sellerCommissionRate: D(10),
        });
        f.db.settlements.push({ workspaceMemberId: 'member' });
      },
      /commission/,
    ],
  ])(
    'refuses a deal with %s and leaves it untouched',
    async (_name, arrange, reason) => {
      const f = fixture();
      arrange(f);
      const before = JSON.stringify(f.db);

      const error = await f.change().catch((cause: unknown) => cause);

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as Error).message).toMatch(reason);
      expect(f.writes).not.toHaveBeenCalled();
      expect(JSON.stringify(f.db)).toBe(before);
    },
  );

  it.each([[{ currency: 'USD', accountId: 'acc-uah' }], [{ currency: 'USD' }]])(
    'refuses a paid deal unless the receiving account is in the new currency: %j',
    async (dto) => {
      const { writes, change } = fixture();

      await expect(change(dto)).rejects.toThrow(/account in USD/);

      expect(writes).not.toHaveBeenCalled();
    },
  );

  // The serializable snapshot is taken before the locks are granted, so the
  // transaction cannot see what the previous lock holder committed meanwhile.
  it('rejects the change when a placement was committed under the deal lock while it waited', async () => {
    const { db, client, tables, writes, change } = fixture();
    const snapshot = await tables.telegramAdSale.findFirst();
    client.$transaction.mockImplementationOnce((run) => {
      db.placements.push({ id: 'pl-3', currency: 'UAH', agreedPrice: D(1) });
      const telegramAdSale = {
        ...tables.telegramAdSale,
        findFirst: () => Promise.resolve(snapshot),
      };
      return Promise.resolve(run({ ...tables, telegramAdSale }));
    });

    await expect(change()).rejects.toBeInstanceOf(ConflictException);

    expect(writes).not.toHaveBeenCalled();
  });

  it('refuses the change when profit was distributed under the member-finance lock while it waited', async () => {
    const { db, client, tables, writes, change } = fixture();
    client.$transaction.mockImplementationOnce((run) => {
      db.distributions.push({
        periodStart: new Date('2026-12-01T00:00:00.000Z'),
        periodEnd: new Date('2026-12-31T23:59:59.999Z'),
      });
      const reinvestmentDistribution = {
        findFirst: () => Promise.resolve(null),
      };
      return Promise.resolve(run({ ...tables, reinvestmentDistribution }));
    });

    await expect(change()).rejects.toThrow(/already distributed/);

    expect(writes).not.toHaveBeenCalled();
  });

  it('rejects the change when the deal was edited after it was checked', async () => {
    const { db, client, writes, change } = fixture();
    client.$transaction.mockImplementationOnce((run) => {
      db.payments[0].updatedAt = new Date('2026-12-02T00:00:00.000Z');
      return Promise.resolve(run(client));
    });

    await expect(change()).rejects.toBeInstanceOf(ConflictException);

    expect(writes).not.toHaveBeenCalled();
  });
});
