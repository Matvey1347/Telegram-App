import { randomUUID } from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  loadCrmActiveDealTotals,
  loadCrmContactPaymentSummary,
} from './telegram-crm-contact-deal-amounts';

// Explicit opt-in: a disposable localhost PostgreSQL only.
const connectionString = process.env.PUBLICATION_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Contact deal amounts with real PostgreSQL', () => {
  let prisma: PrismaClient;

  beforeAll(async () => {
    const target = new URL(connectionString!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)) {
      throw new Error('Requires an explicitly configured localhost database');
    }
    prisma = testPrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString! }),
    });
    await prisma.$connect();
  });
  afterAll(() => prisma.$disconnect());

  it('settles a placement deal by one payment and keeps the rest of an external per-request deal', async () => {
    const marker = `ZZ-9846-${randomUUID()}`;
    const rollback = new Error('rollback');
    const read = prisma.$transaction(async (tx) => {
      // Accounts, channels and the client are irrelevant to the sums: skip the FKs, then roll back.
      await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
      const base = {
        workspaceId: marker,
        advertiserId: marker,
        advertiserName: 'Client',
        settlementCurrency: 'UAH',
      };
      await tx.telegramAdSale.createMany({
        data: [
          { ...base, id: `${marker}-placements` },
          {
            ...base,
            id: `${marker}-external`,
            dealKind: 'LEADS',
            externalChannelOwner: 'Owner',
            externalAgreedAmount: 200,
          },
        ],
      });
      await tx.telegramAdSalePlacement.createMany({
        data: ['one', 'two'].map((channel) => ({
          workspaceId: marker,
          telegramAdSaleId: `${marker}-placements`,
          telegramChannelId: channel,
          scheduledAt: new Date('2026-12-25T10:00:00Z'),
          timezone: 'Europe/Kyiv',
          pricingMode: 'FIXED' as const,
          expectedViews: 100,
          recommendedPrice: 100,
          minimumPrice: 100,
          agreedPrice: 100,
          currency: 'UAH',
        })),
      });
      await tx.telegramAdSalePayment.createMany({
        data: ['placements', 'external'].map((sale) => ({
          workspaceId: marker,
          telegramAdSaleId: `${marker}-${sale}`,
          accountId: marker,
          amount: 100,
          currency: 'UAH',
          amountInPrimaryCurrency: 100,
          exchangeRateToPrimary: 1,
          paidAt: new Date('2026-12-24T10:00:00Z'),
        })),
      });
      const totals = await loadCrmActiveDealTotals(tx as never, marker, [
        {
          id: `${marker}-placements`,
          dealKind: 'PLACEMENT',
          externalAgreedAmount: null,
        },
        {
          id: `${marker}-external`,
          dealKind: 'LEADS',
          externalAgreedAmount: new Prisma.Decimal(200),
        },
      ]);
      const [summary] = await loadCrmContactPaymentSummary(
        tx as never,
        marker,
        marker,
      );
      expect([...totals.values()]).toEqual([
        { agreedAmount: '200', paidAmount: '100', paymentStatus: 'PAID' },
        {
          agreedAmount: '200',
          paidAmount: '100',
          paymentStatus: 'PARTIALLY_PAID',
        },
      ]);
      expect([
        Number(summary.agreedAmount),
        Number(summary.paidAmount),
        Number(summary.outstandingAmount),
      ]).toEqual([400, 200, 100]);
      throw rollback;
    });
    await expect(read).rejects.toBe(rollback);
  });
});
