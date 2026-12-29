import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  includeSaleRelations,
  mapPayment,
  mapPlacement,
} from './telegram-ad-sales-sale-projections';
import { createPayment, updatePayment } from './telegram-ad-sales-payments';
import { updatePlacement } from './telegram-ad-sales-placement-editing';
import { TelegramAdSalesCheckoutService } from './telegram-ad-sales-checkout.service';
import {
  adSaleRecognitionReceiptSelect,
  splitAdSaleReceipt,
} from './domain/ad-sale-revenue-recognition';
import { resolveAdSalesTestDatabaseUrl } from './ad-sales-test-database';

const connectionString = resolveAdSalesTestDatabaseUrl(process.env);
const integration = connectionString ? describe : describe.skip;

// Allocation totals must not depend on the physical order PostgreSQL returns rows in.
integration('Ad sale allocation totals in PostgreSQL row orders', () => {
  let db: PrismaClient;

  beforeAll(() => {
    const url = new URL(connectionString!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      !/^\/ad_sales_qa_[a-zA-Z0-9_]+$/.test(url.pathname)
    ) {
      throw new Error(
        'Allocation order integration requires an explicitly named localhost ad_sales_qa_* scratch database',
      );
    }
    // Read the clustered heap, even when PostgreSQL would prefer an index scan.
    url.searchParams.set(
      'options',
      '-c enable_indexscan=off -c enable_indexonlyscan=off -c enable_bitmapscan=off',
    );
    db = testPrismaClient({
      adapter: new PrismaPg({ connectionString: url.toString() }),
    });
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  /** Rewrites the allocation table in physical amount order. */
  async function clusterByAmount(order: 'ASC' | 'DESC' | 'REGRESSION' = 'ASC') {
    const indexOrder =
      order === 'REGRESSION' ? '((amount < 1), amount)' : `(amount ${order})`;
    await db.$executeRawUnsafe(
      `CREATE INDEX "qa_allocation_amount" ON "TelegramAdSalePaymentAllocation" ${indexOrder}`,
    );
    try {
      await db.$executeRawUnsafe(
        'CLUSTER "TelegramAdSalePaymentAllocation" USING "qa_allocation_amount"',
      );
    } finally {
      await db.$executeRawUnsafe('DROP INDEX "qa_allocation_amount"');
    }
  }

  async function fixture(prices: number[]) {
    const marker = randomUUID();
    const user = await db.user.create({
      data: {
        email: `ad-sales-qa-${marker}@example.invalid`,
        passwordHash: 'fixture',
        name: 'Synthetic QA',
      },
    });
    const workspace = await db.workspace.create({
      data: {
        name: `Ad sales QA ${marker}`,
        primaryCurrency: 'UAH',
        timezone: 'Europe/Warsaw',
      },
    });
    const workspaceId = workspace.id;
    const account = await db.account.create({
      data: { workspaceId, name: 'QA cash', currency: 'UAH' },
    });
    const sale = await db.telegramAdSale.create({
      data: {
        workspaceId,
        advertiserName: 'Synthetic advertiser',
        settlementCurrency: 'UAH',
        status: 'CONFIRMED',
      },
    });
    const channel = await db.telegramChannel.create({
      data: { workspaceId, title: 'Synthetic test channel' },
    });
    const placements: Array<{ id: string }> = [];
    for (const [index, price] of prices.entries()) {
      placements.push(
        await db.telegramAdSalePlacement.create({
          data: {
            workspaceId,
            telegramAdSaleId: sale.id,
            telegramChannelId: channel.id,
            status: 'RESERVED',
            scheduledAt: new Date(Date.UTC(2026, 11, 3, index)),
            timezone: 'Europe/Warsaw',
            pricingMode: 'MANUAL',
            expectedViews: 100,
            recommendedPrice: price,
            minimumPrice: 0,
            agreedPrice: price,
            currency: 'UAH',
          },
        }),
      );
    }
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
      workspace: () => Promise.resolve(workspaceId),
      getSaleDetails: (scope: string, saleId: string) =>
        db.telegramAdSale.findFirstOrThrow({
          where: { id: saleId, workspaceId: scope },
          include: includeSaleRelations(undefined),
        }),
      mapPayment: (payment: Parameters<typeof mapPayment>[1]) =>
        mapPayment(undefined, payment),
      recalculateAdvertiserStats: () => Promise.resolve(undefined),
      resolveRateToPrimary: () =>
        Promise.resolve({ primaryCurrency: 'UAH', rate: 1 }),
      resolveSystemCategory: (scope: string, key: string) =>
        db.transactionCategory.findFirstOrThrow({
          where: { workspaceId: scope, key },
        }),
    };
    const pay = (amount: number, shares: Array<[number, number]>) =>
      createPayment(operations, user.id, sale.id, {
        accountId: account.id,
        amount,
        currency: 'UAH',
        paidAt: '2026-12-01T10:00:00.000Z',
        allocations: shares.map(([index, share]) => ({
          placementId: placements[index].id,
          amount: share,
        })),
        idempotencyKey: randomUUID(),
      });
    const placementOperations: Parameters<typeof updatePlacement>[0] = {
      prisma: db as PrismaService,
      workspace: () => Promise.resolve(workspaceId),
      ensurePlacementBelongsToSale: (scope, saleId, placementId) =>
        db.telegramAdSalePlacement.findFirstOrThrow({
          where: {
            id: placementId,
            workspaceId: scope,
            telegramAdSaleId: saleId,
          },
          include: {
            managedPost: { select: { workspaceId: true, telegramChannelId: true, status: true, scheduledAt: true, scheduleTargetAt: true } }, telegramPost: { select: { workspaceId: true, telegramChannelId: true } },
          },
        }),
      mapPlacement: (value: unknown) =>
        mapPlacement(undefined, value) as unknown,
      assertPlacementTransition: () => undefined,
      invalidateAvailabilityCache: () => undefined,
      notifyAdDeletionDueWorkChanged: () => undefined,
      notificationProjector: undefined,
      telegramManagedPostMoveRequestService: {} as never,
      telegramManagedPostPublicationService: {} as never,
    };
    const editPrice = async (placementId: string, agreedPrice: number) => {
      const current = await db.telegramAdSalePlacement.findUniqueOrThrow({
        where: { id: placementId },
      });
      await updatePlacement(
        placementOperations,
        user.id,
        sale.id,
        placementId,
        {
          agreedPrice,
          currency: 'UAH',
          expectedUpdatedAt: current.updatedAt.toISOString(),
        },
      );
    };
    const cleanup = async () => {
      await db.telegramAdSalePayment.deleteMany({ where: { workspaceId } });
      await db.transaction.deleteMany({ where: { workspaceId } });
      await db.workspace.delete({ where: { id: workspaceId } });
      await db.user.delete({ where: { id: user.id } });
    };
    return {
      user,
      sale,
      placements,
      operations,
      pay,
      editPrice,
      cleanup,
      workspaceId,
      account,
      channel,
    };
  }

  it('judges 101 -> 100 on [100, 4e-18, 4e-18] and a hand-typed share +1 the same in both row orders', async () => {
    const deal = await fixture([101]);
    const placement = deal.placements[0];
    try {
      await deal.pay(100, [[0, 100]]);
      await deal.pay(4e-18, [[0, 4e-18]]);
      await deal.pay(4e-18, [[0, 4e-18]]);
      const own = (await deal.pay(1, [])) as { id: string };
      const order = async () =>
        (
          await db.telegramAdSalePaymentAllocation.findMany({
            where: { telegramAdSalePlacementId: placement.id },
            select: { amount: true },
          })
        ).map((allocation) => allocation.amount.toFixed());
      const expectSameVerdicts = async () => {
        await expect(deal.editPrice(placement.id, 100)).rejects.toThrow(
          'Agreed placement price cannot be lower than active payment allocations',
        );
        const payment = await db.telegramAdSalePayment.findUniqueOrThrow({
          where: { id: own.id },
        });
        await expect(
          updatePayment(deal.operations, deal.user.id, deal.sale.id, own.id, {
            amount: 1,
            allocations: [{ placementId: placement.id, amount: 1 }],
            expectedUpdatedAt: payment.updatedAt.toISOString(),
          }),
        ).rejects.toThrow('Allocation exceeds placement agreedPrice');
      };

      await clusterByAmount('DESC');
      expect(await order()).toEqual([
        '100',
        '0.000000000000000004',
        '0.000000000000000004',
      ]);
      await expectSameVerdicts();
      await clusterByAmount();
      expect(await order()).toEqual([
        '0.000000000000000004',
        '0.000000000000000004',
        '100',
      ]);
      await expectSameVerdicts();

      const payment = await db.telegramAdSalePayment.findUniqueOrThrow({
        where: { id: own.id },
      });
      await updatePayment(deal.operations, deal.user.id, deal.sale.id, own.id, {
        amount: 1,
        allocations: [{ placementId: placement.id, amount: 0.5 }],
        expectedUpdatedAt: payment.updatedAt.toISOString(),
      });
      expect(await order()).toContain('0.5');
    } finally {
      await deal.cleanup();
    }
  }, 30_000);

  it('recognizes thin shares that exactly cover 100 UAH in both row orders', async () => {
    // 99.99999999999999, then 11 x 5.1e-19, then 9.99439e-15: exactly 100.
    const shares: Array<[number, number]> = [
      [0, 99.99999999999999],
      ...Array.from({ length: 11 }, (_, index): [number, number] => [
        index + 1,
        5.1e-19,
      ]),
      [12, 9.99439e-15],
    ];
    const deal = await fixture([100, ...Array.from({ length: 12 }, () => 1)]);
    try {
      const payment = (await deal.pay(100, shares)) as { id: string };
      const recognize = async () => {
        const { transactionId } =
          await db.telegramAdSalePayment.findUniqueOrThrow({
            where: { id: payment.id },
          });
        const receipt = await db.transaction.findUniqueOrThrow({
          where: { id: transactionId! },
          select: adSaleRecognitionReceiptSelect,
        });
        return {
          order: receipt.telegramAdSalePayment!.allocations.map((allocation) =>
            allocation.amount.toFixed(),
          ),
          recognition: splitAdSaleReceipt(receipt, deal.workspaceId),
        };
      };
      const expectRecognized = ({
        recognition,
      }: Awaited<ReturnType<typeof recognize>>) => {
        expect(recognition.ambiguousCash).toBe(0);
        expect(recognition.unallocatedCash).toBe(0);
        expect(recognition.slices).toHaveLength(shares.length);
        expect(
          recognition.slices.reduce(
            (sum, slice) => sum + slice.amountInPrimaryCurrency,
            0,
          ),
        ).toBeCloseTo(100, 10);
      };

      await clusterByAmount('REGRESSION');
      const regressionOrder = await recognize();
      expect(regressionOrder.order[0]).toBe('99.99999999999999');
      expect(regressionOrder.order.at(-1)).toBe('0.00000000000000999439');
      expectRecognized(regressionOrder);
      await clusterByAmount();
      const clustered = await recognize();
      expect(clustered.order[0]).toBe('0.00000000000000000051');
      expect(clustered.order.at(-1)).toBe('99.99999999999999');
      expectRecognized(clustered);
    } finally {
      await deal.cleanup();
    }
  }, 30_000);

  it('splits a checkout payment exactly: prices [4e-19, 100], paid 100, recognized in both orders', async () => {
    const checkout = async (prices: number[]) => {
      const deal = await fixture([]);
      const service = new TelegramAdSalesCheckoutService(
        db as PrismaService,
        {
          resolveAssignedMemberId: () =>
            Promise.resolve({
              workspaceId: deal.workspaceId,
              assignedMemberId: null,
            }),
        } as never,
        { getRate: () => Promise.resolve(1) } as never,
        { ensureSystemCategories: () => Promise.resolve(undefined) } as never,
        { info: () => undefined } as never,
        { clearByPrefix: () => undefined } as never,
        {
          getSale: () => Promise.resolve({}),
          recalculateAdvertiserStats: () => Promise.resolve(undefined),
          createManagedPostFromPlacement: () => Promise.resolve(undefined),
          scheduleSale: () => Promise.resolve(undefined),
        } as never,
      );
      await service.create(deal.user.id, {
        advertiserName: 'Synthetic advertiser',
        origin: 'DIRECT',
        settlementCurrency: 'UAH',
        placements: prices.map((price, index) => ({
          telegramChannelId: deal.channel.id,
          scheduledAt: new Date(Date.UTC(2027, 0, 5, 10 + index)).toISOString(),
          timezone: 'Europe/Warsaw',
          pricingMode: 'FIXED',
          agreedPrice: price,
          expectedViews: 100,
          recommendedPrice: price,
          minimumPrice: 0,
          currency: 'UAH',
        })),
        payment: {
          accountId: deal.account.id,
          amount: 100,
          currency: 'UAH',
          paidAt: '2026-12-01T10:00:00.000Z',
          idempotencyKey: randomUUID(),
        },
      } as never);
      return deal;
    };
    const recognize = async (workspaceId: string) => {
      const receipt = await db.transaction.findFirstOrThrow({
        where: { workspaceId, telegramAdSalePayment: { isNot: null } },
        select: adSaleRecognitionReceiptSelect,
      });
      const recognition = splitAdSaleReceipt(receipt, workspaceId);
      expect(recognition.ambiguousCash).toBe(0);
      expect(recognition.unallocatedCash).toBe(0);
      expect(
        recognition.slices.reduce(
          (sum, slice) => sum + slice.amountInPrimaryCurrency,
          0,
        ),
      ).toBeCloseTo(100, 10);
      return receipt.telegramAdSalePayment!.allocations.map((allocation) =>
        allocation.amount.toFixed(),
      );
    };
    // Editing only the date, or echoing stored shares back as the JSON numbers
    // the client received, keeps the exact stored shares and passes validation.
    const editDateAndEcho = async (
      deal: Awaited<ReturnType<typeof checkout>>,
    ) => {
      const before = await db.telegramAdSalePayment.findFirstOrThrow({
        where: { workspaceId: deal.workspaceId },
        include: { allocations: true },
      });
      const dated = await updatePayment(
        deal.operations,
        deal.user.id,
        before.telegramAdSaleId,
        before.id,
        {
          paidAt: '2026-12-02T10:00:00.000Z',
          expectedUpdatedAt: before.updatedAt.toISOString(),
        },
      );
      const after = await db.telegramAdSalePayment.findUniqueOrThrow({
        where: { id: before.id },
        include: { allocations: true },
      });
      expect(after.paidAt.toISOString()).toBe('2026-12-02T10:00:00.000Z');
      await updatePayment(
        deal.operations,
        deal.user.id,
        before.telegramAdSaleId,
        before.id,
        {
          amount: Number(after.amount),
          allocations: after.allocations.map((allocation) => ({
            placementId: allocation.telegramAdSalePlacementId,
            amount: Number(allocation.amount),
          })),
          notes: 'Echoed',
          expectedUpdatedAt: (dated as { updatedAt: string }).updatedAt,
        },
      );
      const echoed = await db.telegramAdSalePayment.findUniqueOrThrow({
        where: { id: before.id },
        include: { allocations: true },
      });
      expect(echoed.notes).toBe('Echoed');
      for (const rows of [after.allocations, echoed.allocations])
        expect(
          rows.map((allocation) => allocation.amount.toFixed()).sort(),
        ).toEqual(
          before.allocations
            .map((allocation) => allocation.amount.toFixed())
            .sort(),
        );
    };
    const thinFirst = await checkout([4e-19, 100]);
    const thinLast = await checkout([100, 4e-19]);
    try {
      await clusterByAmount('DESC');
      expect(await recognize(thinFirst.workspaceId)).toEqual([
        '99.9999999999999999996',
        '0.0000000000000000004',
      ]);
      expect(await recognize(thinLast.workspaceId)).toEqual(['100']);
      await clusterByAmount();
      expect(await recognize(thinFirst.workspaceId)).toEqual([
        '0.0000000000000000004',
        '99.9999999999999999996',
      ]);
      await editDateAndEcho(thinFirst);
      await editDateAndEcho(thinLast);
      await recognize(thinFirst.workspaceId);
      await recognize(thinLast.workspaceId);
    } finally {
      await thinFirst.cleanup();
      await thinLast.cleanup();
    }
  }, 30_000);
  it('rejects an overflowing payment with 400 before PostgreSQL writes', async () => {
    const deal = await fixture([100]);
    try {
      await expect(deal.pay(1e35, [])).rejects.toMatchObject({ status: 400 });
      expect(
        await db.telegramAdSalePayment.count({
          where: { workspaceId: deal.workspaceId },
        }),
      ).toBe(0);
    } finally {
      await deal.cleanup();
    }
  }, 30_000);
  it('rejects values DECIMAL(65,30) would round (5e-31): create and update in both orders, amounts and prices', async () => {
    // Exactly 100, but PostgreSQL stores each 5e-31 as 1e-30: 100 + 1e-30 over the amount.
    const finer = [
      99, 0.99999999999999, 9.9999999999999e-15, 9e-29, 9e-30, 5e-31, 5e-31,
    ];
    const orders = (shares: number[]) => {
      const indexed = shares.map((share, index): [number, number] => [
        index,
        share,
      ]);
      return [indexed, [...indexed].reverse()];
    };
    const deal = await fixture(finer.map(() => 100));
    const digits = 'Amounts can have at most 30 digits after the decimal point';
    const recognized = async (paymentId: string) => {
      const { transactionId } =
        await db.telegramAdSalePayment.findUniqueOrThrow({
          where: { id: paymentId },
        });
      const receipt = await db.transaction.findUniqueOrThrow({
        where: { id: transactionId! },
        select: adSaleRecognitionReceiptSelect,
      });
      const recognition = splitAdSaleReceipt(receipt, deal.workspaceId);
      expect(recognition.ambiguousCash).toBe(0);
      expect(recognition.unallocatedCash).toBe(0);
      return receipt
        .telegramAdSalePayment!.allocations.map((allocation) =>
          allocation.amount.toFixed(),
        )
        .sort();
    };
    try {
      for (const shares of orders(finer))
        await expect(deal.pay(100, shares)).rejects.toThrow(digits);
      await expect(deal.pay(5e-31, [])).rejects.toThrow(digits);
      expect(
        await db.telegramAdSalePayment.count({
          where: { workspaceId: deal.workspaceId },
        }),
      ).toBe(0);

      // A stored split of exactly 100 (one 1e-30 instead of two 5e-31) keeps its shares.
      const fitting = [...finer.slice(0, 5), 1e-30];
      const payment = (await deal.pay(100, orders(fitting)[0])) as {
        id: string;
      };
      const stored = await recognized(payment.id);
      for (const shares of orders(finer)) {
        const current = await db.telegramAdSalePayment.findUniqueOrThrow({
          where: { id: payment.id },
        });
        await expect(
          updatePayment(
            deal.operations,
            deal.user.id,
            deal.sale.id,
            payment.id,
            {
              amount: 100,
              allocations: shares.map(([index, share]) => ({
                placementId: deal.placements[index].id,
                amount: share,
              })),
              expectedUpdatedAt: current.updatedAt.toISOString(),
            },
          ),
        ).rejects.toThrow(digits);
        await clusterByAmount();
        expect(await recognized(payment.id)).toEqual(stored);
      }
      await expect(
        deal.editPrice(deal.placements[6].id, 5e-31),
      ).rejects.toThrow(digits);
      expect(
        (
          await db.telegramAdSalePlacement.findUniqueOrThrow({
            where: { id: deal.placements[6].id },
          })
        ).agreedPrice.toFixed(),
      ).toBe('100');
    } finally {
      await deal.cleanup();
    }
  }, 30_000);
});
