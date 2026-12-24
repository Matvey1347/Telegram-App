import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { cancelPlacement } from './telegram-ad-placement-cancellation';
import {
  appendPlacementFinancials,
  includeSaleRelations,
  mapPayment,
  mapPlacement,
} from './telegram-ad-sales-sale-projections';
import { createPayment } from './telegram-ad-sales-payments';

const connectionString = process.env.AD_SALES_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Cancelling a placement while it is being paid', () => {
  let db: PrismaClient;

  beforeAll(() => {
    const url = new URL(connectionString!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      !/^\/ad_sales_qa_[a-zA-Z0-9_]+$/.test(url.pathname)
    ) {
      throw new Error(
        'This test requires an explicitly named localhost ad_sales_qa_* scratch database',
      );
    }
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  });
  afterAll(() => db?.$disconnect());

  it('never keeps a paid placement without its post', async () => {
    const marker = randomUUID();
    const user = await db.user.create({
      data: {
        email: `cancel-${marker}@example.invalid`,
        passwordHash: 'fixture',
        name: 'Synthetic QA',
      },
    });
    const { id: workspaceId } = await db.workspace.create({
      data: { name: marker, primaryCurrency: 'USD', timezone: 'UTC' },
    });
    try {
      const account = await db.account.create({
        data: { workspaceId, name: 'QA cash', currency: 'USD' },
      });
      const channel = await db.telegramChannel.create({
        data: { workspaceId, title: 'Synthetic test channel' },
      });
      await db.transactionCategory.create({
        data: {
          workspaceId,
          key: 'channel_advertising_revenue',
          name: 'Ad revenue',
          type: 'income',
        },
      });
      const operations = {
        prisma: db as PrismaService,
        invalidateAvailabilityCache: () => undefined,
        workspace: () => Promise.resolve(workspaceId),
        appendPlacementFinancials: (placement: unknown): unknown =>
          appendPlacementFinancials(undefined, placement),
        mapPlacement: (placement: unknown): unknown =>
          mapPlacement(undefined, placement),
        getSaleDetails: (scope: string, id: string) =>
          db.telegramAdSale.findFirstOrThrow({
            where: { id, workspaceId: scope },
            include: includeSaleRelations(undefined),
          }),
        mapPayment: (payment: Parameters<typeof mapPayment>[1]) =>
          mapPayment(undefined, payment),
        recalculateAdvertiserStats: () => Promise.resolve(undefined),
        resolveRateToPrimary: () =>
          Promise.resolve({ primaryCurrency: 'USD', rate: 1 }),
        resolveSystemCategory: (scope: string, key: string) =>
          db.transactionCategory.findFirstOrThrow({
            where: { workspaceId: scope, key },
          }),
        telegramManagedPostMoveService: {
          deleteManagedPost: (_user: string, _channel: string, id: string) =>
            db.telegramManagedPost.delete({ where: { id } }),
        },
      };
      const member = await db.workspaceMember.create({
        data: { workspaceId, userId: user.id },
      });
      const outcomes = new Set<string>();
      for (let round = 0; round < 12; round += 1) {
        const post = await db.telegramManagedPost.create({
          data: {
            workspaceId,
            telegramChannelId: channel.id,
            title: 'Ad',
            assignedMemberId: member.id,
          },
        });
        const sale = await db.telegramAdSale.create({
          data: {
            workspaceId,
            advertiserName: 'Synthetic advertiser',
            settlementCurrency: 'USD',
            status: 'CONFIRMED',
          },
        });
        const placement = await db.telegramAdSalePlacement.create({
          data: {
            workspaceId,
            telegramAdSaleId: sale.id,
            telegramChannelId: channel.id,
            managedPostId: post.id,
            status: 'SCHEDULED',
            scheduledAt: new Date('2030-01-01T12:00:00Z'),
            timezone: 'UTC',
            pricingMode: 'MANUAL',
            expectedViews: 1,
            recommendedPrice: 10,
            minimumPrice: 0,
            agreedPrice: 10,
            currency: 'USD',
          },
        });
        const pay = () =>
          createPayment(operations, user.id, sale.id, {
            accountId: account.id,
            amount: 10,
            currency: 'USD',
            paidAt: '2026-12-01T10:00:00Z',
            allocations: [{ placementId: placement.id, amount: 10 }],
            idempotencyKey: `${marker}-${round}`,
          });
        const cancel = () =>
          cancelPlacement(operations as never, user.id, sale.id, placement.id);
        // Shift the start a little each round, so both orders and the overlap happen.
        const wait = (ms: number) =>
          new Promise((resolve) => setTimeout(resolve, ms));
        const [paid, cancelled] = await Promise.allSettled([
          wait(Math.max(0, 6 - round) * 2).then(pay),
          wait(Math.max(0, round - 6) * 2).then(cancel),
        ]);
        const after = await db.telegramAdSalePlacement.findUniqueOrThrow({
          where: { id: placement.id },
        });
        outcomes.add(`${paid.status}/${cancelled.status}`);
        if (cancelled.status === 'fulfilled') {
          expect(after).toMatchObject({
            status: 'CANCELLED',
            managedPostId: null,
          });
        } else {
          expect(after).toMatchObject({
            status: 'SCHEDULED',
            managedPostId: post.id,
          });
        }
      }
      // Without a round where one side lost, the race itself was never tried.
      expect([...outcomes].join()).toContain('rejected');
    } finally {
      await db.telegramAdSalePayment.deleteMany({ where: { workspaceId } });
      await db.transaction.deleteMany({ where: { workspaceId } });
      await db.workspace.delete({ where: { id: workspaceId } });
      await db.user.delete({ where: { id: user.id } });
    }
  }, 60_000);
});
