import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import type { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import type { TelegramAdSale } from '@telegram-system/shared';
import { resolveAdSalesTestDatabaseUrl } from './ad-sales-test-database';
import { TelegramAdSaleEditJob } from './telegram-ad-sale-edit-job';
import { saleEditPayload, type SaleEdit } from './telegram-ad-sale-edit-plan';
import {
  convertDeal,
  createPayment,
  updatePayment,
} from './telegram-ad-sales-payments';
import { updatePlacement } from './telegram-ad-sales-placement-editing';
import {
  includeSaleRelations,
  mapPayment,
  mapPlacement,
} from './telegram-ad-sales-sale-projections';

/** Real-PostgreSQL proof that a cut-short edit knows its own saved records. */
const url = resolveAdSalesTestDatabaseUrl(process.env);
const integration = url ? describe : describe.skip;

integration('edits of a deal as a job (real Postgres)', () => {
  let db: PrismaClient;
  let workspaceId: string;
  let userId: string;
  const marker = `zz-27-${randomUUID()}`;

  beforeAll(async () => {
    db = testPrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
    userId = (
      await db.user.create({
        data: {
          email: `${marker}@example.invalid`,
          name: 'ZZ',
          passwordHash: 'x',
        },
      })
    ).id;
    workspaceId = (
      await db.workspace.create({
        data: { name: marker, primaryCurrency: 'USD' },
      })
    ).id;
    await db.transactionCategory.create({
      data: {
        workspaceId,
        key: 'channel_advertising_revenue',
        name: 'Ad revenue',
        type: 'income',
      },
    });
  });

  afterAll(async () => {
    await db?.telegramAdSalePayment.deleteMany({ where: { workspaceId } });
    await db?.transaction.deleteMany({ where: { workspaceId } });
    await db?.workspace.deleteMany({ where: { id: workspaceId } });
    await db?.user.deleteMany({ where: { id: userId } });
    await db?.$disconnect();
  });

  const fixture = async () => {
    const [account, channel] = await Promise.all([
      db.account.create({
        data: { workspaceId, name: 'Cash', currency: 'USD' },
      }),
      db.telegramChannel.create({ data: { workspaceId, title: 'c' } }),
    ]);
    const product = await db.telegramAdProduct.create({
      data: {
        workspaceId,
        telegramChannelId: channel.id,
        name: '1/48',
        topDurationMinutes: 60,
        feedDurationHours: 48,
        deleteAfterHours: 48,
        defaultPricingMode: 'CPM',
        currency: 'USD',
      },
    });
    const { id: saleId } = await db.telegramAdSale.create({
      data: {
        workspaceId,
        advertiserName: 'A',
        settlementCurrency: 'USD',
        status: 'CONFIRMED',
      },
    });
    const placement = await db.telegramAdSalePlacement.create({
      data: {
        workspaceId,
        telegramAdSaleId: saleId,
        telegramChannelId: channel.id,
        status: 'RESERVED',
        scheduledAt: new Date(Date.now() + 86_400_000),
        timezone: 'Europe/Kyiv',
        pricingMode: 'MANUAL',
        expectedViews: 0,
        recommendedPrice: 10,
        minimumPrice: 5,
        agreedPrice: 100,
        currency: 'USD',
      },
    });
    const details = () =>
      db.telegramAdSale.findFirstOrThrow({
        where: { id: saleId, workspaceId },
        include: includeSaleRelations(undefined),
      });
    const operations = {
      prisma: db,
      workspace: () => Promise.resolve(workspaceId),
      getSaleDetails: details,
      ensurePlacementBelongsToSale: () =>
        db.telegramAdSalePlacement.findUniqueOrThrow({
          where: { id: placement.id },
          include: { managedPost: true },
        }),
      mapPlacement: (row: unknown) => mapPlacement(undefined, row) as unknown,
      mapPayment: (row: Parameters<typeof mapPayment>[1]) =>
        mapPayment(undefined, row),
      invalidateAvailabilityCache: () => undefined,
      recalculateAdvertiserStats: () => Promise.resolve(undefined),
      resolveRateToPrimary: () =>
        Promise.resolve({ primaryCurrency: 'USD', rate: 1 }),
      resolveSystemCategory: () =>
        db.transactionCategory.findFirstOrThrow({ where: { workspaceId } }),
    } as never;
    const payment = await createPayment(operations, userId, saleId, {
      accountId: account.id,
      amount: 40,
      currency: 'USD',
      paidAt: new Date().toISOString(),
      allocations: [{ placementId: placement.id, amount: 40 }],
      idempotencyKey: randomUUID(),
    });
    const getSale = async () => {
      const sale = await details();
      return {
        ...sale,
        placements: sale.placements.map(
          (row) => mapPlacement(undefined, row) as unknown,
        ),
        payments: sale.payments.map((row) => mapPayment(undefined, row)),
      } as unknown as TelegramAdSale;
    };
    const writes: string[] = [];
    const sales = {
      getSale,
      updatePlacement: (
        ...[user, sale, id, dto]: [
          string,
          string,
          string,
          Parameters<typeof updatePlacement>[4],
        ]
      ) => {
        writes.push('placement');
        return updatePlacement(operations, user, sale, id, dto);
      },
      updatePayment: (
        ...[user, sale, id, dto]: [
          string,
          string,
          string,
          Parameters<typeof updatePayment>[4],
        ]
      ) => {
        writes.push('payment');
        return updatePayment(operations, user, sale, id, dto);
      },
      convertDeal: (
        user: string,
        sale: string,
        dto: Parameters<typeof convertDeal>[3],
      ) => {
        writes.push('pricing');
        return convertDeal(operations, user, sale, dto);
      },
    };
    /** Runs the job; it is killed right after the step `stopAfter` is saved. */
    const run = async (edit: SaleEdit) => {
      const payload: unknown = JSON.parse(
        JSON.stringify(saleEditPayload(edit, await getSale(), new Date())),
      );
      return (stopAfter = Infinity) => {
        let steps = 0;
        return new TelegramAdSaleEditJob(
          {} as never,
          {} as never,
          {} as never,
        ).run(
          {
            job: { actorUserId: userId, subjectId: saleId, payload } as never,
            checkpoint: () => Promise.resolve(),
            progress: () =>
              ++steps >= stopAfter
                ? Promise.reject(new Error('killed'))
                : Promise.resolve(),
          },
          {
            sales: sales as never,
            posts: {} as never,
            channel: () => Promise.resolve(null),
          },
        );
      };
    };
    return { run, writes, getSale, placement, payment, product, account };
  };

  it('finishes a new price, time, format and payment after a stop past either', async () => {
    const f = await fixture();
    const scheduledAt = new Date(Date.now() + 172_800_000).toISOString();
    const start = await f.run({
      placements: [
        {
          id: f.placement.id,
          expectedUpdatedAt: f.placement.updatedAt.toISOString(),
          scheduledAt,
          timezone: 'Europe/Warsaw',
          agreedPrice: 120.55,
          recommendedPrice: 130.1,
          minimumPrice: 7,
          currency: 'USD',
          manualPriceReason: ' why ',
          telegramAdProductId: f.product.id,
          topDurationMinutes: 90,
        },
      ],
      payments: [
        {
          id: f.payment.id,
          expectedUpdatedAt: f.payment.updatedAt,
          accountId: f.account.id,
          amount: 60.25,
          currency: 'USD',
          paidAt: f.payment.paidAt,
          notes: 'part',
          allocations: [{ placementId: f.placement.id, amount: 60.25 }],
        },
      ],
    });
    await expect(start(1)).rejects.toThrow('killed');
    await expect(start(2)).rejects.toThrow('killed');
    await expect(start()).resolves.toEqual({ status: 'SUCCEEDED' });

    expect(f.writes).toEqual(['placement', 'payment']);
    const sale = await f.getSale();
    expect(sale.placements[0]).toMatchObject({
      scheduledAt,
      agreedPrice: '120.55',
      telegramAdProductId: f.product.id,
      topDurationMinutesSnapshot: 90,
      feedDurationHoursSnapshot: 48,
    });
    expect(sale.payments).toHaveLength(1);
    await expect(
      db.transaction.findMany({ where: { accountId: f.account.id } }),
    ).resolves.toEqual([
      expect.objectContaining({ id: f.payment.transactionId }),
    ]);
  });

  it('does not price a deal per request twice', async () => {
    const f = await fixture();
    const start = await f.run({
      placements: [],
      payments: [],
      pricing: {
        dealKind: 'LEADS',
        expectedAmount: 100,
        count: 30,
        unitPrice: 2.5,
      },
    });
    await expect(start(1)).rejects.toThrow('killed');
    await expect(start()).resolves.toEqual({ status: 'SUCCEEDED' });
    expect(f.writes).toEqual(['pricing']);
    expect((await f.getSale()).placements[0].agreedPrice).toBe('75');
  });

  it('leaves a price saved by somebody else', async () => {
    const f = await fixture();
    const start = await f.run({
      placements: [
        {
          id: f.placement.id,
          expectedUpdatedAt: f.placement.updatedAt.toISOString(),
          scheduledAt: f.placement.scheduledAt.toISOString(),
          timezone: 'Europe/Kyiv',
          agreedPrice: 90,
          currency: 'USD',
        },
      ],
      payments: [],
    });
    await db.telegramAdSalePlacement.update({
      where: { id: f.placement.id },
      data: { agreedPrice: 95 },
    });
    await expect(start()).resolves.toMatchObject({
      status: 'FAILED',
      errorCode: 'AD_SALE_EDIT_CHANGED',
    });
    expect((await f.getSale()).placements[0].agreedPrice).toBe('95');
  });
});
