import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { payLeads } from './telegram-ad-sales-lead-payments';
import { resolveAdSalesTestDatabaseUrl } from './ad-sales-test-database';

/** Task 381 (rest of 378): batch lead payment on 1/10/100 deals, local scratch
 * database only. The single Serializable transaction has a 30 s budget; the
 * measured timings are recorded in tasks/356-audit-hypotheses-check.md. */
const connectionString = resolveAdSalesTestDatabaseUrl(process.env);
const integration = connectionString ? describe : describe.skip;
const TRANSACTION_BUDGET_MS = 30_000;

integration('Batch lead payment scale in PostgreSQL', () => {
  let db: PrismaClient;

  beforeAll(() => {
    const url = new URL(connectionString!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      !/^\/ad_sales_qa_[a-zA-Z0-9_]+$/.test(url.pathname)
    ) {
      throw new Error('Requires a localhost ad_sales_qa_* scratch database');
    }
    db = testPrismaClient({ adapter: new PrismaPg({ connectionString }) });
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  async function seed(deals: number, placementsPerDeal: number) {
    const marker = `ZZ-381-2026-12-21-${randomUUID()}`;
    const user = await db.user.create({
      data: {
        email: `lead-scale-${marker}@example.invalid`,
        passwordHash: 'fixture',
        name: 'Synthetic QA',
      },
    });
    const workspace = await db.workspace.create({
      data: { name: marker, primaryCurrency: 'USD', timezone: 'Europe/Warsaw' },
    });
    const workspaceId = workspace.id;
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
    const sales: { saleId: string; count: number }[] = [];
    for (let i = 0; i < deals; i += 1) {
      const sale = await db.telegramAdSale.create({
        data: {
          workspaceId,
          dealKind: 'LEADS',
          financeSkipped: true,
          advertiserName: `Buyer ${i}`,
          settlementCurrency: 'PLN',
        },
      });
      await db.telegramAdSalePlacement.createMany({
        data: Array.from({ length: placementsPerDeal }, () => ({
          workspaceId,
          telegramAdSaleId: sale.id,
          telegramChannelId: channel.id,
          status: 'RESERVED',
          scheduledAt: new Date('2026-12-03T12:00:00Z'),
          timezone: 'Europe/Warsaw',
          pricingMode: 'MANUAL',
          expectedViews: 100,
          recommendedPrice: 0,
          minimumPrice: 0,
          agreedPrice: 0,
          currency: 'PLN',
        })),
      });
      sales.push({ saleId: sale.id, count: 2 });
    }
    const operations = {
      prisma: db as PrismaService,
      invalidateAvailabilityCache: () => undefined,
      workspace: () => Promise.resolve(workspaceId),
      recalculateAdvertiserStats: () => Promise.resolve(undefined),
      resolveRateToPrimary: () =>
        Promise.resolve({ primaryCurrency: 'USD', rate: 0.25 }),
      resolveSystemCategory: () => Promise.resolve(category),
    };
    const cleanup = async () => {
      await db.telegramAdSalePayment.deleteMany({ where: { workspaceId } });
      await db.transaction.deleteMany({ where: { workspaceId } });
      await db.workspace.delete({ where: { id: workspaceId } });
      await db.user.delete({ where: { id: user.id } });
    };
    return { workspaceId, user, account, sales, operations, cleanup };
  }

  it.each([
    [1, 1],
    [10, 1],
    [100, 1],
    [100, 5],
  ])(
    'pays %i deals with %i placements inside the transaction budget',
    async (deals, placements) => {
      const f = await seed(deals, placements);
      try {
        const started = performance.now();
        await payLeads(f.operations, f.user.id, {
          sales: f.sales,
          unitPrice: 1.25,
          currency: 'PLN',
          accountId: f.account.id,
          paidAt: '2026-12-01T10:00:00.000Z',
        });
        const ms = Math.round(performance.now() - started);
        console.info(
          `lead-payment-scale deals=${deals} placements=${placements} ms=${ms}`,
        );
        expect(
          await db.telegramAdSalePayment.count({
            where: { workspaceId: f.workspaceId },
          }),
        ).toBe(deals);
        expect(ms).toBeLessThan(TRANSACTION_BUDGET_MS);
      } finally {
        await f.cleanup();
      }
    },
    120_000,
  );
});
