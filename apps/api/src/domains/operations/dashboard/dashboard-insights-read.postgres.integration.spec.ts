import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { DashboardInsightsReadService } from './dashboard-insights-read.service';

import { DashboardReadService } from './dashboard-read.service';
import { dashboardRecognitionRows } from './dashboard-ad-sale-recognition';

const connectionString = process.env.DASHBOARD_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('Dashboard sales in PostgreSQL', () => {
  let db: PrismaClient;
  beforeAll(() => {
    const target = new URL(connectionString!);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(target.hostname))
      throw new Error(
        'Dashboard integration tests require a localhost database',
      );
    db = testPrismaClient({ adapter: new PrismaPg({ connectionString }) });
  });
  afterAll(async () => db?.$disconnect());

  it('counts booked deals in the ledger period without counting unpaid or deleted receipts', async () => {
    const { id: workspaceId } = await db.workspace.create({
      data: { name: 'Dashboard sales QA' },
    });
    try {
      const { id: accountId } = await db.account.create({
        data: { workspaceId, name: 'Ledger', currency: 'UAH' },
      });
      const from = new Date('2026-11-01T00:00:00.000Z');
      const to = new Date('2026-11-30T23:59:59.999Z');
      const inPeriod = new Date('2026-11-14T12:00:00.000Z');
      const outOfPeriod = new Date('2026-10-29T12:00:00.000Z');
      const [booked, deleted] = await Promise.all(
        ['Booked', 'Deleted receipt', 'Unpaid'].map((advertiserName) =>
          db.telegramAdSale.create({
            data: {
              workspaceId,
              advertiserName,
              settlementCurrency: 'UAH',
              status: 'RESERVED',
              createdAt: outOfPeriod,
            },
          }),
        ),
      );
      const money = {
        workspaceId,
        accountId,
        currency: 'UAH',
        amount: 100,
        amountInPrimaryCurrency: 100,
        exchangeRateToPrimary: 1,
      };
      for (const deal of [booked, deleted]) {
        const receipt = await db.transaction.create({
          data: {
            ...money,
            type: 'income',
            category: 'Ad Sales',
            date: inPeriod,
            deletedAt: deal.id === deleted.id ? inPeriod : null,
          },
        });
        await db.telegramAdSalePayment.create({
          data: {
            ...money,
            transactionId: receipt.id,
            telegramAdSaleId: deal.id,
            paidAt: outOfPeriod,
          },
        });
      }
      const read = new DashboardInsightsReadService(
        db as PrismaService,
        {} as never,
        {} as never,
      );
      await expect(
        read.salesForPeriod(workspaceId, from, to, true),
      ).resolves.toMatchObject({
        total: 1,
        unassigned: 1,
        revenueBySeller: [],
      });
    } finally {
      await db.telegramAdSalePayment.deleteMany({ where: { workspaceId } });
      await db.transaction.deleteMany({ where: { workspaceId } });
      await db.workspace.delete({ where: { id: workspaceId } });
    }
  });

  it('reads cash and placement revenue separately using the real payment allocation joins', async () => {
    const { id: workspaceId } = await db.workspace.create({
      data: {
        name: 'Ad revenue recognition QA ' + randomUUID(),
        primaryCurrency: 'PLN',
        timezone: 'Europe/Warsaw',
      },
    });
    try {
      const paidAt = new Date('2025-12-01T10:00:00Z');
      const account = await db.account.create({
        data: { workspaceId, name: 'Ledger', currency: 'PLN' },
      });
      const sale = await db.telegramAdSale.create({
        data: {
          workspaceId,
          advertiserName: 'Synthetic advertiser',
          status: 'CONFIRMED',
          settlementCurrency: 'PLN',
        },
      });
      const channels = await Promise.all(
        ['A', 'B', 'C'].map((title) =>
          db.telegramChannel.create({ data: { workspaceId, title } }),
        ),
      );
      const placements = await Promise.all(
        channels.map((channel, index) =>
          db.telegramAdSalePlacement.create({
            data: {
              workspaceId,
              telegramAdSaleId: sale.id,
              telegramChannelId: channel.id,
              status: 'SCHEDULED',
              scheduledAt: new Date(Date.UTC(2025, 11, index * 2 + 2, 23, 30)),
              timezone: 'Europe/Warsaw',
              pricingMode: 'FIXED',
              expectedViews: 100,
              recommendedPrice: 200,
              minimumPrice: 100,
              agreedPrice: 200,
              currency: 'PLN',
            },
          }),
        ),
      );
      const money = {
        workspaceId,
        accountId: account.id,
        amount: 600,
        currency: 'PLN',
        amountInPrimaryCurrency: 600,
        exchangeRateToPrimary: 1,
      };
      const receipt = await db.transaction.create({
        data: {
          ...money,
          type: 'income',
          category: 'Channel advertising revenue',
          date: paidAt,
        },
      });
      await db.telegramAdSalePayment.create({
        data: {
          ...money,
          telegramAdSaleId: sale.id,
          transactionId: receipt.id,
          paidAt,
          allocations: {
            create: placements.map((p) => ({
              workspaceId,
              telegramAdSalePlacementId: p.id,
              amount: 200,
              currency: 'PLN',
              amountInPrimaryCurrency: 200,
            })),
          },
        },
      });
      const reads = new DashboardReadService(db as PrismaService, {} as never);
      const insights = new DashboardInsightsReadService(
        db as PrismaService,
        {} as never,
        {} as never,
      );
      const read = async (day: number) => {
        const from = new Date(Date.UTC(2025, 11, day));
        const to = new Date(Date.UTC(2025, 11, day + 1) - 1);
        const data = await reads.load(workspaceId, from, to);
        return {
          data,
          recognized: dashboardRecognitionRows(
            data.periodTransactions,
            workspaceId,
            data.period,
          ),
          from,
          to,
        };
      };
      const cash = await read(1);
      expect(cash.recognized.cashFlow.income).toBe(600);
      expect(cash.recognized.income).toHaveLength(0);
      expect(cash.data.accountRows[0].balance).toBe(600);
      for (const [index, day] of [3, 5, 7].entries()) {
        const { recognized, data } = await read(day);
        expect(recognized.cashFlow.income).toBe(0);
        expect(recognized.income).toMatchObject([
          {
            telegramChannelId: channels[index].id,
            amountInPrimaryCurrency: 200,
          },
        ]);
        expect(data.revenueByChannel.get(channels[index].id)).toBe(200);
        expect(data.operatingProfitAllTime).toBe(600);
      }
      const third = await read(3);
      expect(
        await insights.salesForPeriod(workspaceId, third.from, third.to, true),
      ).toMatchObject({
        revenueBySeller: [{ id: null, name: null, amount: 200 }],
      });
      await db.telegramAdSalePlacement.update({
        where: { id: placements[1].id },
        data: { scheduledAt: new Date('2025-12-08T11:00:00Z') },
      });
      expect((await read(5)).recognized.income).toHaveLength(0);
      expect((await read(8)).recognized.income).toMatchObject([
        { telegramChannelId: channels[1].id, amountInPrimaryCurrency: 200 },
      ]);
      const preserved = await db.transaction.findUniqueOrThrow({
        where: { id: receipt.id },
      });
      expect(preserved.date).toEqual(paidAt);
      expect(Number(preserved.amount)).toBe(600);
      await db.transaction.update({
        where: { id: receipt.id },
        data: { deletedAt: new Date() },
      });
      expect((await read(3)).recognized.income).toHaveLength(0);
    } finally {
      await db.telegramAdSalePayment.deleteMany({ where: { workspaceId } });
      await db.transaction.deleteMany({ where: { workspaceId } });
      await db.workspace.delete({ where: { id: workspaceId } });
    }
  });

  it('compares subscriber totals since channel addition within the period and workspace', async () => {
    const workspaces = await Promise.all(
      ['Primary', 'Other'].map((name) =>
        db.workspace.create({ data: { name } }),
      ),
    );
    const [primary, other] = workspaces;
    try {
      const createOwned = async (
        workspaceId: string,
        title: string,
        archivedAt?: Date,
      ) => {
        const account = await db.telegramUserAccountIntegration.create({
          data: {
            workspaceId,
            label: title,
            apiId: '1',
            apiHashEncrypted: 'fixture',
            apiHashIv: 'fixture',
            apiHashAuthTag: 'fixture',
          },
        });
        return db.telegramChannel.create({
          data: {
            workspaceId,
            title,
            archivedAt,
            createdAt: new Date(Date.UTC(2026, 10, 9, 12)),
            adminLinks: {
              create: {
                workspaceId,
                telegramUserAccountIntegrationId: account.id,
              },
            },
          },
        });
      };
      const [own, archived, external, unrelated] = await Promise.all([
        createOwned(primary.id, 'Own'),
        createOwned(primary.id, 'Archived', new Date(2026, 10, 9)),
        db.telegramChannel.create({
          data: { workspaceId: primary.id, title: 'External' },
        }),
        createOwned(other.id, 'Unrelated'),
      ]);
      const day = (day: number) => new Date(Date.UTC(2026, 10, day));
      await db.telegramChannelAudienceSnapshot.createMany({
        data: [
          {
            telegramChannelId: own.id,
            workspaceId: primary.id,
            collectedAt: day(9),
            subscribersCount: 9000,
          },
          {
            telegramChannelId: own.id,
            workspaceId: primary.id,
            collectedAt: day(10),
            subscribersCount: 1000,
          },
          {
            telegramChannelId: own.id,
            workspaceId: primary.id,
            collectedAt: day(11),
            subscribersCount: 700,
          },
          {
            telegramChannelId: own.id,
            workspaceId: primary.id,
            collectedAt: day(12),
            subscribersCount: 800,
            pendingJoinRequestsCount: 1000,
          },
          {
            telegramChannelId: own.id,
            workspaceId: primary.id,
            collectedAt: day(13),
            subscribersCount: 100,
          },
          ...[archived.id, external.id, unrelated.id].flatMap(
            (telegramChannelId, index) =>
              [10, 12].map((date) => ({
                telegramChannelId,
                workspaceId: index === 2 ? other.id : primary.id,
                collectedAt: day(date),
                subscribersCount: 500,
              })),
          ),
        ].map((row) => ({ postsWindow: 5, ...row })),
      });

      const read = new DashboardInsightsReadService(
        db as PrismaService,
        {} as never,
        {} as never,
      );
      const measured = {
        telegramChannelId: own.id,
        opening: 1000,
        closing: 800,
        openingAt: day(10),
        closingAt: day(12),
        partial: false,
      };
      await expect(
        read.subscriberChangeForPeriod(primary.id, day(1), day(12)),
      ).resolves.toEqual([measured]);
      await expect(
        read.subscriberChangeForPeriod(primary.id, day(10), day(12)),
      ).resolves.toEqual([measured]);
      await expect(
        read.subscriberChangeForPeriod(primary.id, day(10), day(10)),
      ).resolves.toEqual([]);
    } finally {
      await db.workspace.deleteMany({
        where: { id: { in: workspaces.map(({ id }) => id) } },
      });
    }
  });

  it('reads bounded direct VP and stored publisher-folder joins and saves workspace pricing', async () => {
    const { id: workspaceId } = await db.workspace.create({
      data: { name: 'Dashboard VP report', primaryCurrency: 'UAH' },
    });
    const user = await db.user.create({
      data: {
        name: 'Reporting fixture',
        email: `${randomUUID()}@example.invalid`,
        passwordHash: 'unused',
      },
    });
    try {
      const day = (day: number) => new Date(Date.UTC(2026, 10, day));
      const channel = await db.telegramChannel.create({
        data: { workspaceId, title: 'Reporting channel' },
      });
      const [direct, publisher, paid] = await Promise.all(
        ['direct', 'publisher', 'paid'].map((type) =>
          db.telegramInviteLink.create({
            data: {
              workspaceId,
              telegramChannelId: channel.id,
              name: type,
              url: `https://example.invalid/${type}`,
            },
          }),
        ),
      );
      await db.crossPromotionPlan.create({
        data: {
          workspaceId,
          createdByUserId: user.id,
          kind: 'DIRECT_MUTUAL',
          status: 'COMPLETED',
          title: 'Exchange',
          scheduledAt: day(10),
          trackingEndsAt: day(13),
          publicationPost: {},
          targets: [{ telegramChannelId: channel.id, inviteLinkId: direct.id }],
          baselineTargetCounters: [
            { inviteLinkId: direct.id, joinedCount: 20, requestedCount: 100 },
          ],
        },
      });
      await db.telegramInviteLinkSnapshot.createMany({
        data: [
          {
            workspaceId,
            telegramChannelId: channel.id,
            inviteLinkId: direct.id,
            syncedAt: day(12),
            joinedCount: 38,
            requestedCount: 108,
          },
          {
            workspaceId,
            telegramChannelId: channel.id,
            inviteLinkId: direct.id,
            syncedAt: day(11),
            joinedCount: 34,
            requestedCount: 112,
          },
          {
            workspaceId,
            telegramChannelId: channel.id,
            inviteLinkId: direct.id,
            syncedAt: day(14),
            joinedCount: 99,
          },
        ],
      });
      const folder = await db.mutualPromotionFolder.create({
        data: {
          workspaceId,
          createdByUserId: user.id,
          title: 'Folder',
          status: 'COMPLETED',
          startsAt: day(10),
          endsAt: day(13),
        },
      });
      const paidChannel = await db.telegramChannel.create({
        data: { workspaceId, title: 'Paid' },
      });
      await db.telegramInviteLink.update({
        where: { id: paid.id },
        data: { telegramChannelId: paidChannel.id },
      });
      await db.mutualPromotionFolderParticipant.createMany({
        data: [
          {
            workspaceId,
            folderId: folder.id,
            telegramChannelId: channel.id,
            inviteLinkId: publisher.id,
            role: 'PUBLISHER',
            inviteLinkMode: 'REUSABLE',
            inviteJoinedAtStart: 4,
            inviteJoinedAtEnd: 12,
          },
          {
            workspaceId,
            folderId: folder.id,
            telegramChannelId: paidChannel.id,
            inviteLinkId: paid.id,
            role: 'PAID',
            inviteLinkMode: 'REUSABLE',
            inviteJoinedAtStart: 4,
            inviteJoinedAtEnd: 40,
          },
        ],
      });
      const insights = new DashboardInsightsReadService(
        db as PrismaService,
        {} as never,
        {} as never,
      );
      expect(
        await insights.mutualPromotionForPeriod(workspaceId, day(9), day(14)),
      ).toEqual(
        expect.arrayContaining([
          {
            inviteLinkId: direct.id,
            channelId: channel.id,
            arrivals: 26,
            partial: false,
          },
          {
            inviteLinkId: publisher.id,
            channelId: channel.id,
            arrivals: 8,
            partial: true,
          },
        ]),
      );
      const rows = await insights.mutualPromotionForPeriod(
        workspaceId,
        day(11),
        day(14),
      );
      expect(rows.some(({ inviteLinkId }) => inviteLinkId === paid.id)).toBe(
        false,
      );
      expect(
        rows.find(({ inviteLinkId }) => inviteLinkId === publisher.id)?.arrivals,
      ).toBeNull();
      const reads = new DashboardReadService(db as PrismaService, {} as never);
      const price = { amount: 7, currency: 'UAH' };
      await expect(reads.setRequestPrice(workspaceId, price)).resolves.toEqual(
        price,
      );
      await expect(reads.setRequestPrice(workspaceId, price)).resolves.toEqual(
        price,
      );
      await expect(
        reads.setRequestPrice(workspaceId, { ...price, currency: 'USD' }),
      ).rejects.toThrow();
      await expect(
        reads.setRequestPrice(workspaceId, { ...price, amount: 1e-7 }),
      ).rejects.toThrow('6 decimal places');
      const saved = await db.workspace.findUniqueOrThrow({
        where: { id: workspaceId },
      });
      expect(Number(saved.dashboardRequestPrice)).toBe(7);
      expect(saved.dashboardRequestPriceCurrency).toBe('UAH');
    } finally {
      await db.mutualPromotionFolderParticipant.deleteMany({
        where: { workspaceId },
      });
      await db.workspace.delete({ where: { id: workspaceId } });
      await db.user.delete({ where: { id: user.id } });
    }
  });
});
