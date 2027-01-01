import { Prisma, TelegramAdSaleStatus } from '@prisma/client';
import { recalculateAdvertiserStats } from './telegram-ad-sales-advertiser-identity';

jest.mock('../telegram-crm/telegram-crm-system-tags.service', () => ({
  syncPurchasedCrmTags: jest.fn().mockResolvedValue(undefined),
}));

const D = (v: number | string) => new Prisma.Decimal(v);

type Sale = {
  status: TelegramAdSaleStatus;
  createdAt: Date;
  placements: { agreedPrice: Prisma.Decimal | null }[];
  payments: {
    amount: Prisma.Decimal;
    amountInPrimaryCurrency: Prisma.Decimal;
  }[];
};

// Reference: the previous quadratic algorithm (includes on the sales array).
function reference(sales: Sale[]) {
  const completed = sales.filter((s) =>
    (
      [
        TelegramAdSaleStatus.CONFIRMED,
        TelegramAdSaleStatus.IN_PROGRESS,
        TelegramAdSaleStatus.COMPLETED,
      ] as TelegramAdSaleStatus[]
    ).includes(s.status),
  );
  const customer = sales.filter((s) => {
    if (completed.includes(s)) return true;
    const agreed = s.placements.reduce(
      (a, p) => a.add(p.agreedPrice ?? 0),
      D(0),
    );
    const paid = s.payments.reduce((a, p) => a.add(p.amount), D(0));
    return agreed.greaterThan(0) && paid.greaterThanOrEqualTo(agreed);
  });
  const dates = customer
    .map((s) => s.createdAt)
    .sort((a, b) => a.getTime() - b.getTime());
  const revenue = sales.reduce(
    (a, s) =>
      a.add(
        s.payments.reduce((x, p) => x.add(p.amountInPrimaryCurrency), D(0)),
      ),
    D(0),
  );
  return {
    totalSalesCount: sales.length,
    completedSalesCount: completed.length,
    totalPlacementsCount: sales.reduce((a, s) => a + s.placements.length, 0),
    totalRevenueInPrimaryCurrency: revenue,
    averageOrderValueInPrimaryCurrency: sales.length
      ? revenue.div(sales.length)
      : D(0),
    firstPurchaseAt: dates[0] ?? null,
    lastPurchaseAt: dates[dates.length - 1] ?? null,
    repeatCustomerAt: dates[1] ?? null,
  };
}

function makeSales(n: number): Sale[] {
  const statuses = [
    TelegramAdSaleStatus.DRAFT,
    TelegramAdSaleStatus.CONFIRMED,
    TelegramAdSaleStatus.IN_PROGRESS,
    TelegramAdSaleStatus.COMPLETED,
  ];
  return Array.from({ length: n }, (_, i) => ({
    status: statuses[i % statuses.length],
    createdAt: new Date(Date.UTC(2026, 0, 1) + i * 60_000),
    placements: [
      { agreedPrice: D(100) },
      { agreedPrice: i % 5 === 0 ? null : D(50) },
    ],
    payments:
      i % 3 === 0
        ? []
        : [
            {
              amount: D(i % 2 ? 150 : 40),
              amountInPrimaryCurrency: D(i % 2 ? 150 : 40),
            },
          ],
  }));
}

async function run(sales: Sale[]) {
  const update = jest.fn().mockResolvedValue({});
  const findMany = jest.fn().mockResolvedValue(sales);
  const tx = { telegramAdSale: { findMany }, telegramAdvertiser: { update } };
  await recalculateAdvertiserStats(
    { prisma: {} } as never,
    'w',
    'a',
    tx as never,
  );
  return { findMany, update, data: update.mock.calls[0][0].data };
}

describe('recalculateAdvertiserStats', () => {
  it('uses a transaction when called with the root client', async () => {
    const tx = {
      telegramAdSale: { findMany: jest.fn().mockResolvedValue([]) },
      telegramAdvertiser: { update: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn((work: (value: typeof tx) => unknown) =>
        Promise.resolve(work(tx)),
      ),
    };
    await recalculateAdvertiserStats(
      { prisma } as never,
      'w',
      'a',
      prisma as never,
    );
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });
  it.each([5, 12, 1000])(
    'matches the reference result on %i mixed-status sales',
    async (n) => {
      const sales = makeSales(n);
      const { data } = await run(sales);
      const expected = reference(sales);
      expect(data).toEqual(expected);
    },
  );

  it('uses one narrow read and one write for 1000 sales', async () => {
    const { findMany, update } = await run(makeSales(1000));
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
    const args = findMany.mock.calls[0][0];
    expect(args.include).toBeUndefined();
    expect(args.select.placements).toEqual({ select: { agreedPrice: true } });
    expect(args.select.payments.select).toEqual({
      amount: true,
      amountInPrimaryCurrency: true,
    });
  });

  it('does not call Array.includes per sale', async () => {
    const spy = jest.spyOn(Array.prototype, 'includes');
    await run(makeSales(1000));
    const calls = spy.mock.calls.length;
    spy.mockRestore();
    expect(calls).toBeLessThan(50);
  });

  it('counts fully paid non-completed sales as purchases, not partially paid or unpriced ones', async () => {
    const at = (day: number) => new Date(Date.UTC(2026, 1, day));
    const draft = (day: number, agreed: number | null, paid: number): Sale => ({
      status: TelegramAdSaleStatus.DRAFT,
      createdAt: at(day),
      placements: [{ agreedPrice: agreed === null ? null : D(agreed) }],
      payments: paid ? [{ amount: D(paid), amountInPrimaryCurrency: D(paid) }] : [],
    });
    const sales = [draft(1, 100, 100), draft(2, 100, 60), draft(3, null, 50), draft(4, 100, 150)];
    const { data } = await run(sales);
    expect(data).toEqual(reference(sales));
    expect(data.firstPurchaseAt).toEqual(at(1));
    expect(data.lastPurchaseAt).toEqual(at(4));
    expect(data.repeatCustomerAt).toEqual(at(4));
    expect(data.completedSalesCount).toBe(0);
  });

  it('handles an advertiser without sales', async () => {
    const { data } = await run([]);
    expect(data).toEqual(reference([]));
  });
});
