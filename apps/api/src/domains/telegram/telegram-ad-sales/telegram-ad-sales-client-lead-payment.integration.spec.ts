import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { payLeads } from './telegram-ad-sales-lead-payments';
import { resolveAdSalesTestDatabaseUrl } from './ad-sales-test-database';

/** Task 9939: one client pays several leads deals, by price × count or by one amount. */
const connectionString = resolveAdSalesTestDatabaseUrl(process.env);
const integration = connectionString ? describe : describe.skip;

integration('Leads payment of one client in PostgreSQL', () => {
  let db: PrismaClient;
  let f: Awaited<ReturnType<typeof seed>>;

  beforeAll(() => {
    const url = new URL(connectionString!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      !/^\/ad_sales_qa_[a-zA-Z0-9_]+$/.test(url.pathname)
    )
      throw new Error('Requires a localhost ad_sales_qa_* scratch database');
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  });
  afterAll(() => db?.$disconnect());
  beforeEach(async () => {
    f = await seed();
  });
  afterEach(async () => {
    const where = { workspaceId: f.workspaceId };
    await db.telegramAdSalePayment.deleteMany({ where });
    await db.transaction.deleteMany({ where });
    await db.workspace.delete({ where: { id: f.workspaceId } });
    await db.user.delete({ where: { id: f.user.id } });
  });

  async function seed() {
    const marker = `ZZ-9939-${randomUUID()}`;
    const user = await db.user.create({
      data: {
        email: `client-leads-${marker}@example.invalid`,
        passwordHash: 'fixture',
        name: 'Synthetic QA',
      },
    });
    const { id: workspaceId } = await db.workspace.create({
      data: { name: marker, primaryCurrency: 'USD', timezone: 'Europe/Warsaw' },
    });
    const account = await db.account.create({
      data: { workspaceId, name: 'QA cash', currency: 'PLN' },
    });
    const channel = await db.telegramChannel.create({
      data: { workspaceId, title: 'Synthetic test channel' },
    });
    const category = await db.transactionCategory.create({
      data: {
        workspaceId,
        key: 'channel_advertising_revenue',
        name: 'Ad revenue',
        type: 'income',
      },
    });
    const [client, other] = await Promise.all(
      ['Client', 'Other'].map((displayName) =>
        db.telegramAdvertiser.create({ data: { workspaceId, displayName } }),
      ),
    );
    const deal = async (
      advertiserId: string,
      more: { leadUnitPrice?: number; leadCount?: number } = {},
      currency = 'PLN',
      placements = 1,
    ) => {
      const sale = await db.telegramAdSale.create({
        data: {
          workspaceId,
          advertiserId,
          advertiserName: 'Buyer',
          dealKind: 'LEADS',
          settlementCurrency: currency,
          ...more,
        },
      });
      await db.telegramAdSalePlacement.createMany({
        data: Array.from({ length: placements }, () => ({
          workspaceId,
          telegramAdSaleId: sale.id,
          telegramChannelId: channel.id,
          status: 'RESERVED' as const,
          scheduledAt: new Date('2026-12-03T12:00:00Z'),
          timezone: 'Europe/Warsaw',
          pricingMode: 'MANUAL' as const,
          expectedViews: 100,
          recommendedPrice: 0,
          minimumPrice: 0,
          agreedPrice: 0,
          currency,
        })),
      });
      return sale.id;
    };
    const operations = {
      prisma: db as PrismaService,
      invalidateAvailabilityCache: () => undefined,
      workspace: () => Promise.resolve(workspaceId),
      recalculateAdvertiserStats: () => Promise.resolve(undefined),
      resolveRateToPrimary: () =>
        Promise.resolve({ primaryCurrency: 'USD', rate: 0.25 }),
      resolveSystemCategory: () => Promise.resolve(category),
    };
    const pay = (
      dto: Omit<
        Parameters<typeof payLeads>[2],
        'accountId' | 'currency' | 'paidAt'
      >,
    ) =>
      payLeads(operations, user.id, {
        accountId: account.id,
        currency: 'PLN',
        paidAt: '2026-12-01T10:00:00.000Z',
        advertiserId: client.id,
        ...dto,
      });
    return { workspaceId, user, client, other, deal, pay };
  }

  const received = async (saleId: string) =>
    (
      await db.telegramAdSalePayment.findMany({
        where: { telegramAdSaleId: saleId },
        orderBy: { createdAt: 'asc' },
      })
    ).map((payment) => payment.amount.toNumber());
  const owed = async (saleId: string) =>
    (
      await db.telegramAdSalePlacement.findMany({
        where: { telegramAdSaleId: saleId },
      })
    ).reduce((sum, p) => sum + Math.round(p.agreedPrice.toNumber() * 100), 0) /
    100;
  const receipts = () =>
    db.transaction.findMany({ where: { workspaceId: f.workspaceId } });
  const unpaid = (...ids: string[]) =>
    ids.map((saleId) => ({ saleId, paid: false }));

  it('takes the price of each deal', async () => {
    const [a, b] = [await f.deal(f.client.id), await f.deal(f.client.id)];
    await f.pay({
      sales: [
        { saleId: a, count: 3, unitPrice: 1.5, paid: false },
        { saleId: b, count: 2, unitPrice: 4, paid: false },
      ],
    });
    expect([await received(a), await received(b)]).toEqual([[4.5], [8]]);
    await expect(
      db.telegramAdSale.findUniqueOrThrow({ where: { id: b } }),
    ).resolves.toMatchObject({ leadCount: 2 });
  });

  it('splits one amount to the cent over deals and their placements', async () => {
    const ids = [
      await f.deal(f.client.id),
      await f.deal(f.client.id, {}, 'PLN', 3),
      await f.deal(f.client.id),
    ];
    await f.pay({ totalAmount: 100, sales: unpaid(...ids) });
    const parts = (await Promise.all(ids.map(received))).flat();
    expect([...parts].sort()).toEqual([33.33, 33.33, 33.34]);
    expect(await Promise.all(ids.map(owed))).toEqual(parts);
    const total = (await receipts()).reduce(
      (sum, row) => sum + Math.round(row.amount.toNumber() * 100),
      0,
    );
    expect(total).toBe(10000);
  });

  it('splits one amount by the agreed price and count and keeps them', async () => {
    const a = await f.deal(f.client.id, { leadUnitPrice: 2, leadCount: 30 });
    const b = await f.deal(f.client.id, { leadUnitPrice: 1, leadCount: 20 });
    await f.pay({ totalAmount: 60, sales: unpaid(a, b) });
    expect([await received(a), await received(b)]).toEqual([[45], [15]]);
    const kept = await db.telegramAdSale.findUniqueOrThrow({
      where: { id: a },
    });
    expect([kept.leadUnitPrice?.toNumber(), kept.leadCount]).toEqual([2, 30]);
  });

  it('records a repeated or racing submit once', async () => {
    const ids = [await f.deal(f.client.id), await f.deal(f.client.id)];
    const dto = {
      totalAmount: 10.01,
      idempotencyKey: 'once',
      sales: unpaid(...ids),
    };
    const racing = await Promise.allSettled([1, 2, 3].map(() => f.pay(dto)));
    expect(racing.map((result) => result.status)).toEqual(
      Array(3).fill('fulfilled'),
    );
    await f.pay(dto);
    expect(await receipts()).toHaveLength(2);
  });

  it('refuses the same payment from a second window instead of topping up', async () => {
    const id = await f.deal(f.client.id);
    const pay = (idempotencyKey: string) =>
      f.pay({ totalAmount: 10, idempotencyKey, sales: unpaid(id) });
    const racing = await Promise.allSettled([pay('w-1'), pay('w-2')]);
    expect(racing.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    await expect(pay('w-3')).rejects.toThrow(/Reload lead deals/);
    expect(await received(id)).toEqual([10]);
    // A payment on top of a paid deal is asked for openly.
    await f.pay({ totalAmount: 5, sales: [{ saleId: id, paid: true }] });
    expect(await received(id)).toEqual([10, 5]);
    expect(await owed(id)).toBe(15);
  });

  it('does not reuse a key for another split', async () => {
    const [a, b] = [await f.deal(f.client.id), await f.deal(f.client.id)];
    await f.pay({ totalAmount: 10, idempotencyKey: 'k', sales: unpaid(a) });
    await expect(
      f.pay({ totalAmount: 30, idempotencyKey: 'k', sales: unpaid(a, b) }),
    ).rejects.toThrow(/Reload lead deals/);
    expect(await receipts()).toHaveLength(1);
  });

  it('writes nothing for another currency, client, or an unclear amount', async () => {
    const mine = await f.deal(f.client.id);
    const usd = await f.deal(f.client.id, {}, 'USD');
    const foreign = await f.deal(f.other.id);
    for (const sales of [
      unpaid(mine, usd),
      unpaid(mine, foreign),
      unpaid(mine, 'missing'),
    ])
      await expect(f.pay({ totalAmount: 10, sales })).rejects.toThrow(
        /Reload lead deals/,
      );
    for (const dto of [
      { sales: unpaid(mine) },
      { unitPrice: 2, sales: unpaid(mine) },
      { totalAmount: 10, unitPrice: 2, sales: unpaid(mine) },
      { totalAmount: 10, sales: [{ saleId: mine, count: 2 }] },
      { totalAmount: 0.01, sales: unpaid(mine, usd) },
    ])
      await expect(f.pay(dto)).rejects.toThrow(/amount/);
    expect(await receipts()).toEqual([]);
    expect(await owed(mine)).toBe(0);
  });
});
