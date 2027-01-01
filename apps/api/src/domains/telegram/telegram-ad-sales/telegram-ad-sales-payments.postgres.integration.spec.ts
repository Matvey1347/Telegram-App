import { recalculateAdvertiserStats } from './telegram-ad-sales-advertiser-identity';
import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import type { PrismaService } from '../../../prisma/prisma.service';
import {
  includeSaleRelations,
  mapPayment,
  mapPlacement,
} from './telegram-ad-sales-sale-projections';
import {
  convertDeal,
  createPayment,
  updatePayment,
  voidPayment,
} from './telegram-ad-sales-payments';
import { TelegramAdSalePaymentDeletionService } from './telegram-ad-sale-payment-deletion.service';
import { payLeads } from './telegram-ad-sales-lead-payments';
import { updatePlacement } from './telegram-ad-sales-placement-editing';
import { updatePaymentNotes } from './telegram-ad-sale-payment-write';
import { resolveAdSalesTestDatabaseUrl } from './ad-sales-test-database';
import { lockCrmTagSettings } from '../telegram-crm/telegram-crm-system-tags.service';
import { TelegramCrmAudiencePurchaseEventService } from '../telegram-crm/telegram-crm-audience-purchase-event.service';

const connectionString = resolveAdSalesTestDatabaseUrl(process.env);
const integration = connectionString ? describe : describe.skip;

function rendezvous(total = 2) {
  let arrived = 0;
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  return async () => {
    arrived += 1;
    if (arrived === total) release();
    await ready;
  };
}

/** Both operations observe the same payment version before their writes begin.
 * Prisma query extension remains confined to this integration fixture. */
function withPaymentReadBarrier(
  client: PrismaClient,
  gate: () => Promise<void>,
) {
  return client.$extends({
    query: {
      telegramAdSalePayment: {
        async findFirst({ args, query }) {
          const result = await query(args);
          await gate();
          return result;
        },
      },
    },
  }) as unknown as PrismaClient;
}

function assertSingleCommit(results: PromiseSettledResult<unknown>[]) {
  expect(
    results.filter((result) => result.status === 'fulfilled'),
  ).toHaveLength(1);
  const rejected = results.find((result) => result.status === 'rejected');
  if (rejected?.status !== 'rejected')
    throw new Error('Expected competing write rejection');
  expect(rejected.reason).toBeInstanceOf(ConflictException);
}

integration('Ad sale payment concurrency in PostgreSQL', () => {
  let db: PrismaClient;
  let second: PrismaClient;

  beforeAll(() => {
    const url = new URL(connectionString!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      !/^\/ad_sales_qa_[a-zA-Z0-9_]+$/.test(url.pathname)
    ) {
      throw new Error(
        'Payment integration requires an explicitly named localhost ad_sales_qa_* scratch database',
      );
    }
    db = testPrismaClient({ adapter: new PrismaPg({ connectionString }) });
    second = testPrismaClient({ adapter: new PrismaPg({ connectionString }) });
  });

  afterAll(async () => {
    await Promise.all([db?.$disconnect(), second?.$disconnect()]);
  });

  async function fixture() {
    const marker = `ZZ-339-${new Date().toISOString().slice(0, 10)}-${randomUUID()}`;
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
        primaryCurrency: 'USD',
        timezone: 'Europe/Warsaw',
      },
    });
    const workspaceId = workspace.id;
    const cleanup = async () => {
      await db.telegramAdSalePayment.deleteMany({ where: { workspaceId } });
      await db.transaction.deleteMany({ where: { workspaceId } });
      await db.workspace.delete({ where: { id: workspaceId } });
      await db.user.delete({ where: { id: user.id } });
    };
    try {
      const account = await db.account.create({
        data: { workspaceId, name: 'QA cash', currency: 'PLN' },
      });
      const sale = await db.telegramAdSale.create({
        data: {
          workspaceId,
          advertiserName: 'Synthetic advertiser',
          settlementCurrency: 'PLN',
          status: 'CONFIRMED',
        },
      });
      const channel = await db.telegramChannel.create({
        data: { workspaceId, title: 'Synthetic test channel' },
      });
      const paidAt = new Date('2026-12-01T10:00:00Z');
      const placementData = {
        workspaceId,
        telegramAdSaleId: sale.id,
        telegramChannelId: channel.id,
        status: 'RESERVED',
        scheduledAt: new Date('2026-12-03T12:00:00Z'),
        timezone: 'Europe/Warsaw',
        pricingMode: 'MANUAL',
        expectedViews: 100,
        recommendedPrice: 100,
        minimumPrice: 100,
        agreedPrice: 100,
        currency: 'PLN',
      } as const;
      const placement = await db.telegramAdSalePlacement.create({
        data: placementData,
      });
      await db.transactionCategory.createMany({
        data: [
          {
            workspaceId,
            key: 'channel_advertising_revenue',
            name: 'Ad revenue',
            type: 'income',
          },
          {
            workspaceId,
            key: 'telegram_ad_sales_reversal',
            name: 'Ad reversal',
            type: 'expense',
          },
        ],
      });
      const operationSet = (
        client: PrismaClient,
        gate?: () => Promise<void>,
      ) => ({
        prisma: client as PrismaService,
        invalidateAvailabilityCache: () => undefined,
        workspace: () => Promise.resolve(workspaceId),
        getSaleDetails: (workspaceId: string, saleId: string) =>
          client.telegramAdSale.findFirstOrThrow({
            where: { id: saleId, workspaceId },
            include: includeSaleRelations(undefined),
          }),
        mapPayment: (payment: Parameters<typeof mapPayment>[1]) =>
          mapPayment(undefined, payment),
        recalculateAdvertiserStats: () => Promise.resolve(undefined),
        resolveRateToPrimary: () =>
          Promise.resolve({
            primaryCurrency: 'USD',
            rate: 0.25,
          }),
        resolveSystemCategory: async (scope: string, key: string) => {
          await gate?.();
          return client.transactionCategory.findFirstOrThrow({
            where: { workspaceId: scope, key },
          });
        },
      });
      return {
        workspaceId,
        user,
        account,
        sale,
        placement,
        placementData,
        paidAt,
        marker,
        operationSet,
        cleanup,
      };
    } catch (error) {
      await cleanup();
      throw error;
    }
  }

  it('commits a payment while preserving an audience tag chosen after its snapshot', async () => {
    const f = await fixture();
    const { workspaceId, sale, user } = f;
    let release!: () => void;
    let ready!: () => void;
    const paymentReady = new Promise<void>((resolve) => { ready = resolve; });
    const manualDone = new Promise<void>((resolve) => { release = resolve; });
    let payment: Promise<unknown> | undefined;
    try {
      const advertiser = await db.telegramAdvertiser.create({ data: { workspaceId, displayName: f.marker } });
      await db.telegramAdSale.update({ where: { id: sale.id }, data: { advertiserId: advertiser.id } });
      const internal = await db.telegramAdvertiserTag.create({ data: { workspaceId, name: 'внут', audienceKey: 'внут' } });
      const external = await db.telegramAdvertiserTag.create({ data: { workspaceId, name: 'внеш', audienceKey: 'внеш' } });
      await db.telegramAdCrmWorkspaceSettings.create({ data: { workspaceId, purchaseTagId: internal.id } });
      const ops = {
        ...f.operationSet(db),
        recalculateAdvertiserStats: async (scope: string, id: string, tx: Prisma.TransactionClient) => {
          ready();
          await manualDone;
          await recalculateAdvertiserStats({ prisma: db as PrismaService }, scope, id, tx);
        },
      };
      payment = createPayment(ops, user.id, sale.id, {
        accountId: f.account.id, amount: 100, currency: 'PLN', paidAt: f.paidAt.toISOString(),
        allocations: [{ placementId: f.placement.id, amount: 100 }], idempotencyKey: f.marker,
      });
      await paymentReady;
      await second.$transaction(async (tx) => {
        await lockCrmTagSettings(tx, workspaceId);
        await tx.telegramAdvertiserTagAssignment.create({
          data: { workspaceId, advertiserId: advertiser.id, tagId: external.id, assignedByUserId: user.id },
        });
      });
      release();
      await payment;
      await new TelegramCrmAudiencePurchaseEventService(db as PrismaService).drain();
      expect(await db.telegramAdSalePayment.count({ where: { workspaceId } })).toBe(1);
      expect(await db.telegramAdvertiserTagAssignment.findMany({
        where: { workspaceId, advertiserId: advertiser.id, tagId: { in: [internal.id, external.id] } }, select: { tagId: true },
      })).toEqual([{ tagId: external.id }]);
    } finally {
      release?.();
      if (payment) await payment.catch(() => undefined);
      await db.telegramCrmAudiencePurchaseEvent.deleteMany({ where: { workspaceId } });
      await f.cleanup();
    }
  }, 30_000);

  it('rolls back failed stats and repairs stale revenue on payment replay', async () => {
    const f = await fixture();
    const { workspaceId, sale, user } = f;
    try {
      const advertiser = await db.telegramAdvertiser.create({
        data: { workspaceId, displayName: f.marker },
      });
      const where = { id: advertiser.id };
      await db.telegramAdSale.update({
        where: { id: sale.id },
        data: { advertiserId: advertiser.id },
      });
      let failUpdate = true;
      const client = db.$extends({
        query: {
          telegramAdvertiser: {
            update({ args, query }) {
              if (failUpdate) throw new Error('Advertiser update failed');
              return query(args);
            },
          },
        },
      }) as unknown as PrismaService;
      const ops = {
        ...f.operationSet(client),
        recalculateAdvertiserStats: (
          scope: string,
          id: string,
          tx = client as Prisma.TransactionClient,
        ) => recalculateAdvertiserStats({ prisma: client }, scope, id, tx),
      };
      const pay = () =>
        createPayment(ops, user.id, sale.id, {
          accountId: f.account.id,
          amount: 100,
          currency: 'PLN',
          paidAt: f.paidAt.toISOString(),
          allocations: [{ placementId: f.placement.id, amount: 100 }],
          idempotencyKey: f.marker,
        });
      const revenue = async () =>
        (
          await db.telegramAdvertiser.findUniqueOrThrow({ where })
        ).totalRevenueInPrimaryCurrency.toNumber();
      const entries = () => db.transaction.count({ where: { workspaceId } });
      await expect(pay()).rejects.toThrow('Advertiser update failed');
      expect(await entries()).toBe(0);
      expect(
        await db.telegramAdSalePayment.count({ where: { workspaceId } }),
      ).toBe(0);
      failUpdate = false;
      const payment = await pay();
      expect(await revenue()).toBe(25);
      await db.telegramAdvertiser.update({
        where,
        data: { totalRevenueInPrimaryCurrency: 0 },
      });
      expect((await pay()).id).toBe(payment.id);
      expect(await revenue()).toBe(25);
      expect(await entries()).toBe(1);

      const reverse = () =>
        voidPayment(ops, user.id, sale.id, payment.id, { reason: f.marker });
      failUpdate = true;
      await expect(reverse()).rejects.toThrow('Advertiser update failed');
      expect(await entries()).toBe(1);
      expect(await revenue()).toBe(25);
      failUpdate = false;
      await reverse();
      expect(await revenue()).toBe(0);
      await db.telegramAdvertiser.update({
        where,
        data: { totalRevenueInPrimaryCurrency: 25 },
      });
      await reverse();
      expect(await revenue()).toBe(0);
      expect(await entries()).toBe(2);
    } finally {
      await f.cleanup();
    }
  });

  it('prices unpaid leads atomically and converts each receipt once', async () => {
    const f = await fixture();
    const { workspaceId } = f;
    const operations = f.operationSet(db);
    try {
      const sales = await Promise.all(
        [2, 3].map(async (count) => {
          const lead = await db.telegramAdSale.create({
            data: {
              workspaceId,
              dealKind: 'LEADS',
              financeSkipped: true,
              advertiserName: 'Buyer',
              settlementCurrency: 'PLN',
            },
          });
          await db.telegramAdSalePlacement.create({
            data: {
              ...f.placementData,
              telegramAdSaleId: lead.id,
              agreedPrice: 0,
            },
          });
          return { saleId: lead.id, count };
        }),
      );
      const dto = {
        sales,
        unitPrice: 1.25,
        currency: 'PLN',
        accountId: f.account.id,
        paidAt: f.paidAt.toISOString(),
      };
      await expect(
        payLeads(operations, f.user.id, { ...dto, currency: 'USD' }),
      ).rejects.toThrow();
      await expect(
        payLeads(operations, f.user.id, {
          ...dto,
          sales: [sales[0], { ...sales[1], saleId: f.sale.id }],
        }),
      ).rejects.toThrow();
      expect(await db.transaction.count({ where: { workspaceId } })).toBe(0);
      expect(
        await db.telegramAdSalePlacement.count({
          where: { workspaceId, agreedPrice: 0 },
        }),
      ).toBe(2);
      await expect(
        payLeads(operations, f.user.id, dto, 'other-member'),
      ).rejects.toThrow();
      await payLeads(operations, f.user.id, dto);
      const rows = await db.transaction.findMany({
        where: { workspaceId },
        orderBy: { amount: 'asc' },
      });
      expect(
        rows.map((r) => [
          r.amount.toNumber(),
          r.amountInPrimaryCurrency.toNumber(),
        ]),
      ).toEqual([
        [2.5, 0.625],
        [3.75, 0.9375],
      ]);
      const placements = await db.telegramAdSalePlacement.findMany({
        where: { workspaceId, sale: { dealKind: 'LEADS' } },
        orderBy: { agreedPrice: 'asc' },
      });
      expect(placements.map((p) => p.agreedPrice.toNumber())).toEqual([
        2.5, 3.75,
      ]);

      // A second payment on the paid deals tops them up: the new leads are added,
      // earlier receipts and their transactions are not rewritten.
      const beforeIds = rows.map((r) => r.id);
      await payLeads(operations, f.user.id, {
        ...dto,
        unitPrice: 2,
        sales: sales.map(({ saleId }) => ({ saleId, count: 1 })),
      });
      const topped = await db.transaction.findMany({
        where: { workspaceId },
        orderBy: { amount: 'asc' },
      });
      expect(topped.map((r) => r.amount.toNumber())).toEqual([2, 2, 2.5, 3.75]);
      for (const row of rows) {
        const same = topped.find((t) => t.id === row.id)!;
        expect(same.amount.toNumber()).toBe(row.amount.toNumber());
      }
      expect(topped.filter((t) => beforeIds.includes(t.id))).toHaveLength(2);
      const toppedSales = await db.telegramAdSale.findMany({
        where: { workspaceId, dealKind: 'LEADS' },
        orderBy: { leadCount: 'asc' },
        include: { placements: true },
      });
      expect(toppedSales.map((x) => x.leadCount)).toEqual([3, 4]);
      expect(
        toppedSales.map((x) =>
          x.placements.reduce((sum, p) => sum + p.agreedPrice.toNumber(), 0),
        ),
      ).toEqual([4.5, 5.75]);
      expect(toppedSales.map((x) => x.leadUnitPrice?.toNumber())).toEqual([
        2, 2,
      ]);

      // The same submit repeated (double click, client retry) with one key records
      // nothing new, also when the repeats race; a different key is a new top-up.
      const keyed = {
        ...dto,
        unitPrice: 1,
        sales: sales.map(({ saleId }) => ({ saleId, count: 1 })),
      };
      const snapshot = async () => ({
        receipts: await db.telegramAdSalePayment.count({
          where: { workspaceId },
        }),
        sales: (
          await db.telegramAdSale.findMany({
            where: { workspaceId, dealKind: 'LEADS' },
            orderBy: { leadCount: 'asc' },
            select: { leadCount: true },
          })
        ).map((x) => x.leadCount),
      });
      const before = await snapshot();
      await payLeads(operations, f.user.id, {
        ...keyed,
        idempotencyKey: 'k-1',
      });
      const once = await snapshot();
      expect(once.receipts).toBe(before.receipts + 2);
      expect(once.sales).toEqual([before.sales[0]! + 1, before.sales[1]! + 1]);
      await payLeads(operations, f.user.id, {
        ...keyed,
        idempotencyKey: 'k-1',
      });
      expect(await snapshot()).toEqual(once);
      const racing = await Promise.allSettled([
        payLeads(operations, f.user.id, { ...keyed, idempotencyKey: 'k-2' }),
        payLeads(operations, f.user.id, { ...keyed, idempotencyKey: 'k-2' }),
        payLeads(operations, f.user.id, { ...keyed, idempotencyKey: 'k-2' }),
      ]);
      expect(racing.every((r) => r.status === 'fulfilled')).toBe(true);
      const afterRace = await snapshot();
      expect(afterRace.receipts).toBe(once.receipts + 2);
      expect(afterRace.sales).toEqual([once.sales[0]! + 1, once.sales[1]! + 1]);
      expect(await db.transaction.count({ where: { workspaceId } })).toBe(
        afterRace.receipts,
      );

      // A deal with several receipts can still be raised; receipts stay as they are.
      const total = async (id: string) =>
        (
          await db.telegramAdSalePlacement.findMany({
            where: { telegramAdSaleId: id },
          })
        ).reduce((sum, p) => sum + p.agreedPrice.toNumber(), 0);
      const receipts = () =>
        db.telegramAdSalePayment.findMany({
          where: { workspaceId },
          orderBy: { id: 'asc' },
          include: { allocations: true, transaction: true },
        });
      const untouched = await receipts();
      const reprice = async (id: string, count: number) =>
        convertDeal(operations, f.user.id, id, {
          dealKind: 'LEADS',
          unitPrice: 2,
          count,
          expectedAmount: await total(id),
        });
      await reprice(sales[0].saleId, 20);
      expect(await total(sales[0].saleId)).toBe(40);
      expect(await receipts()).toEqual(untouched);

      // An unpaid deal whose count was saved earlier can still be paid: the first
      // receipt replaces the planned count and amount.
      const planned = await db.telegramAdSale.create({
        data: {
          workspaceId,
          dealKind: 'LEADS',
          advertiserName: 'Planned',
          settlementCurrency: 'PLN',
        },
      });
      await db.telegramAdSalePlacement.create({
        data: {
          ...f.placementData,
          telegramAdSaleId: planned.id,
          agreedPrice: 0,
        },
      });
      await reprice(planned.id, 6);
      await payLeads(operations, f.user.id, {
        ...dto,
        unitPrice: 2,
        sales: [{ saleId: planned.id, count: 4 }],
      });
      expect(await total(planned.id)).toBe(8);
      await expect(
        db.telegramAdSale.findUniqueOrThrow({ where: { id: planned.id } }),
      ).resolves.toMatchObject({ leadCount: 4, financeSkipped: false });

      // A deal with an external total keeps it in step: replaced, then added to.
      await db.telegramAdSale.update({
        where: { id: f.sale.id },
        data: { dealKind: 'LEADS', externalAgreedAmount: 100 },
      });
      for (const owed of [8, 16]) {
        await payLeads(operations, f.user.id, {
          ...dto,
          unitPrice: 2,
          sales: [{ saleId: f.sale.id, count: 4 }],
        });
        const stored = await db.telegramAdSale.findUniqueOrThrow({
          where: { id: f.sale.id },
        });
        expect(Number(stored.externalAgreedAmount)).toBe(owed);
      }
    } finally {
      await f.cleanup();
    }
  });

  it('pays the debt of a repriced lead deal with one more receipt and leaves the first untouched', async () => {
    const f = await fixture();
    const { workspaceId, user, sale, placement } = f;
    try {
      const ops = f.operationSet(db);
      const pay = (amount: number, idempotencyKey: string) =>
        createPayment(ops, user.id, sale.id, {
          accountId: f.account.id,
          currency: 'PLN',
          amount,
          paidAt: f.paidAt.toISOString(),
          allocations: [{ placementId: placement.id, amount }],
          idempotencyKey,
        });
      const receipts = () =>
        db.telegramAdSalePayment.findMany({
          where: { workspaceId },
          include: { transaction: true, allocations: true },
          orderBy: { createdAt: 'asc' },
        });
      await pay(100, `${f.marker}-1`);
      const [first] = await receipts();
      await convertDeal(ops, user.id, sale.id, {
        dealKind: 'LEADS',
        unitPrice: 25,
        count: 6,
        expectedAmount: 100,
      });

      await pay(50, `${f.marker}-2`);
      // A lost answer is retried with the same key: the money is recorded once.
      await pay(50, `${f.marker}-2`);
      // Nothing is owed any more, so another receipt cannot be attributed to the deal.
      await expect(pay(50, `${f.marker}-3`)).rejects.toThrow(
        'Allocation exceeds',
      );

      const stored = await receipts();
      expect(stored).toHaveLength(2);
      expect(stored[0]).toEqual(first);
      expect(Number(stored[1].amount)).toBe(50);
      expect(Number(stored[1].transaction?.amount)).toBe(50);
      expect(await db.transaction.count({ where: { workspaceId } })).toBe(2);
      const deal = await ops.getSaleDetails(workspaceId, sale.id);
      expect(deal.leadCount).toBe(6);
      expect(Number(deal.placements[0].agreedPrice)).toBe(150);
    } finally {
      await f.cleanup();
    }
  });

  it('keeps an unpaid lead price without debt, then records the entered price once to the cent', async () => {
    const f = await fixture();
    const operations = f.operationSet(db);
    try {
      await db.telegramAdSale.update({
        where: { id: f.sale.id },
        data: { dealKind: 'LEADS' },
      });
      await db.telegramAdSalePlacement.update({
        where: { id: f.placement.id },
        data: { agreedPrice: 0 },
      });
      await convertDeal(operations, f.user.id, f.sale.id, {
        dealKind: 'LEADS',
        paymentLater: true,
        unitPrice: 6.55,
        expectedAmount: 0,
      });
      const before = await operations.getSaleDetails(f.workspaceId, f.sale.id);
      expect(before.leadUnitPrice?.toNumber()).toBe(6.55);
      expect(before.leadCount).toBeNull();
      expect(before.placements[0].agreedPrice.toNumber()).toBe(0);
      expect(
        await db.transaction.count({ where: { workspaceId: f.workspaceId } }),
      ).toBe(0);
      const payment = {
        sales: [{ saleId: f.sale.id, count: 3 }],
        unitPrice: 6.57,
        currency: 'PLN',
        accountId: f.account.id,
        paidAt: f.paidAt.toISOString(),
        idempotencyKey: 'lead-later',
      };
      await payLeads(operations, f.user.id, payment);
      await payLeads(operations, f.user.id, payment);
      const after = await operations.getSaleDetails(f.workspaceId, f.sale.id);
      expect(after.leadUnitPrice?.toNumber()).toBe(6.57);
      expect(after.leadCount).toBe(3);
      expect(after.placements[0].agreedPrice.toNumber()).toBe(19.71);
      expect(
        await db.transaction.count({ where: { workspaceId: f.workspaceId } }),
      ).toBe(1);
    } finally {
      await f.cleanup();
    }
  });

  it('creates the agreed amount when deferral is turned off with unchanged lead values', async () => {
    const f = await fixture();
    try {
      await db.telegramAdSale.update({
        where: { id: f.sale.id },
        data: { dealKind: 'LEADS', leadUnitPrice: 5, leadCount: 10 },
      });
      await db.telegramAdSalePlacement.update({
        where: { id: f.placement.id },
        data: { agreedPrice: 0 },
      });
      const operations = f.operationSet(db);
      await convertDeal(operations, f.user.id, f.sale.id, {
        dealKind: 'LEADS',
        unitPrice: 5,
        count: 10,
        expectedAmount: 0,
      });
      const saved = await operations.getSaleDetails(f.workspaceId, f.sale.id);
      expect(saved.placements[0].agreedPrice.toNumber()).toBe(50);
      expect(
        await db.transaction.count({ where: { workspaceId: f.workspaceId } }),
      ).toBe(0);
    } finally {
      await f.cleanup();
    }
  });

  it('converts a funded deal without reposting cash and never rewrites the receipt on repricing', async () => {
    const {
      user,
      account,
      sale,
      placement,
      paidAt,
      operationSet,
      cleanup,
      workspaceId,
    } = await fixture();
    try {
      const ops = operationSet(db);
      await createPayment(ops, user.id, sale.id, {
        accountId: account.id,
        currency: 'PLN',
        amount: 100,
        paidAt: paidAt.toISOString(),
        allocations: [{ placementId: placement.id, amount: 100 }],
      });
      const receipt = () =>
        db.telegramAdSalePayment.findFirstOrThrow({
          where: { workspaceId },
          include: { transaction: true, allocations: true },
        });
      const before = await receipt();
      const convert = (count: number, expectedAmount = 100) =>
        convertDeal(ops, user.id, sale.id, {
          dealKind: 'LEADS',
          unitPrice: 12.5,
          count,
          expectedAmount,
        });
      await convert(8);
      expect(await receipt()).toEqual(before);
      const stored = () => ops.getSaleDetails(workspaceId, sale.id);
      expect(await stored()).toMatchObject({
        dealKind: 'LEADS',
        leadCount: 8,
        leadUnitPrice: new Prisma.Decimal(12.5),
      });
      // A higher amount never creates money: the difference stays unpaid.
      await convert(10);
      expect(await receipt()).toEqual(before);
      expect(Number((await stored()).placements[0].agreedPrice)).toBe(125);
      // Money already received cannot be repriced away.
      await expect(convert(6, 125)).rejects.toThrow('Adjust individual');
      expect((await stored()).leadCount).toBe(10);
      await expect(convert(9)).rejects.toBeInstanceOf(ConflictException);
      await convertDeal(ops, user.id, sale.id, {
        dealKind: 'PLACEMENT',
        expectedAmount: 125,
      });
      expect(await stored()).toMatchObject({
        dealKind: 'PLACEMENT',
        leadCount: null,
        leadUnitPrice: null,
      });
      expect(await receipt()).toEqual(before);
      expect(await db.transaction.count({ where: { workspaceId } })).toBe(1);
    } finally {
      await cleanup();
    }
  });

  it.each([
    ['records one receipt after a cancelled write', 1, 0, true],
    ['returns the receipt of the competing request that commits just after', 1, 100, true],
    ['does not return the receipt of another amount under the same key', 1, 99, false],
    ['leaves no money behind when every write is cancelled', 3, 0, false],
  ])('%s, when there is nothing to replay yet', async (_name, cancelled, competing, recorded) => {
    const { workspaceId, user, account, sale, placement, paidAt, marker, operationSet, cleanup } = await fixture();
    try {
      const dto = {
        accountId: account.id, amount: 100, currency: 'PLN', paidAt: paidAt.toISOString(),
        allocations: [{ placementId: placement.id, amount: 100 }], idempotencyKey: marker,
      };
      let writes = 0, lookups = 0;
      // What PostgreSQL does to the loser of two serializable writes, also before the winner has committed.
      const client = db.$extends({
        query: {
          telegramAdSalePayment: {
            async findFirst({ args, query }) {
              const found = await query(args);
              lookups += 1;
              if (competing && lookups === 2) 
                await createPayment(operationSet(second), user.id, sale.id, {
                  ...dto, amount: competing, allocations: [{ placementId: placement.id, amount: competing }],
                });
              return found;
            },
            async create({ args, query }) {
              writes += 1;
              if (writes <= cancelled)
                throw new Prisma.PrismaClientKnownRequestError('write conflict', { code: 'P2034', clientVersion: 'test' });
              return query(args);
            },
          },
        },
      }) as unknown as PrismaClient;
      const request = createPayment(operationSet(client), user.id, sale.id, dto);
      if (recorded) await expect(request).resolves.toHaveProperty('id');
      else await expect(request).rejects.toBeInstanceOf(ConflictException);
      const count = recorded || competing ? 1 : 0;
      expect(await db.telegramAdSalePayment.count({ where: { workspaceId } })).toBe(count);
      expect(await db.transaction.count({ where: { workspaceId } })).toBe(count);
    } finally {
      await cleanup();
    }
  });

  it('admits one idempotent receipt and atomically resolves a competing note edit and reversal', async () => {
    const {
      workspaceId,
      user,
      account,
      sale,
      placement,
      paidAt,
      marker,
      operationSet,
      cleanup,
    } = await fixture();
    try {
      const creationGate = rendezvous();
      const dto = {
        accountId: account.id,
        amount: 100,
        currency: 'PLN',
        paidAt: paidAt.toISOString(),
        allocations: [{ placementId: placement.id, amount: 100 }],
        idempotencyKey: marker,
      };
      const created: unknown[] = await Promise.all([
        createPayment(operationSet(db, creationGate), user.id, sale.id, dto),
        createPayment(
          operationSet(second, creationGate),
          user.id,
          sale.id,
          dto,
        ),
      ]);
      const payment = await db.telegramAdSalePayment.findFirstOrThrow({
        where: { workspaceId, telegramAdSaleId: sale.id },
      });
      expect(created[0]).toHaveProperty('id', payment.id);
      expect(created[1]).toHaveProperty('id', payment.id);
      expect(
        await db.telegramAdSalePayment.count({ where: { workspaceId } }),
      ).toBe(1);
      expect(await db.transaction.count({ where: { workspaceId } })).toBe(1);
      expect(
        await db.telegramAdSalePaymentAllocation.count({
          where: { workspaceId },
        }),
      ).toBe(1);

      // A repeated key with changed intent must not pretend the original
      // payment recorded the second amount.
      await expect(
        createPayment(operationSet(db), user.id, sale.id, {
          ...dto,
          amount: 99,
          allocations: [{ placementId: placement.id, amount: 99 }],
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      // Stale UI version is rejected even after a first edit has fully committed.
      await updatePayment(operationSet(db), user.id, sale.id, payment.id, {
        notes: 'First edit',
        expectedUpdatedAt: payment.updatedAt.toISOString(),
      });
      await expect(
        updatePayment(operationSet(second), user.id, sale.id, payment.id, {
          amount: 90,
          allocations: [{ placementId: placement.id, amount: 90 }],
          expectedUpdatedAt: payment.updatedAt.toISOString(),
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      const edited = await db.telegramAdSalePayment.findUniqueOrThrow({
        where: { id: payment.id },
      });
      expect(edited.amount.equals(100)).toBe(true);
      expect(edited.notes).toBe('First edit');

      // Both mutations read the same active version before admitting a write.
      // The loser must roll back the entire change, including any made reversal.
      const editGate = rendezvous();
      const edit = async () => {
        await editGate();
        return second.$transaction((tx) =>
          updatePaymentNotes(tx, edited, 'Edited concurrently'),
        );
      };
      const raced = await Promise.allSettled([
        voidPayment(operationSet(db, editGate), user.id, sale.id, payment.id, {
          reason: 'QA refund',
        }),
        edit(),
      ]);
      expect(
        raced.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1);
      const rejected = raced.find((result) => result.status === 'rejected');
      if (rejected?.status !== 'rejected')
        throw new Error('Expected a rejected competing write');
      expect(rejected.reason).toBeInstanceOf(ConflictException);

      let saved = await db.telegramAdSalePayment.findUniqueOrThrow({
        where: { id: payment.id },
        include: {
          transaction: true,
          reversalTransaction: true,
          allocations: true,
        },
      });
      expect(saved.transaction?.date).toEqual(paidAt);
      expect(saved.transaction?.amount.equals(saved.amount)).toBe(true);
      expect(
        saved.transaction?.amountInPrimaryCurrency.equals(
          saved.amountInPrimaryCurrency,
        ),
      ).toBe(true);
      expect(saved.exchangeRateToPrimary.equals(new Prisma.Decimal(0.25))).toBe(
        true,
      );
      expect(saved.allocations).toHaveLength(1);
      if (saved.status === 'ACTIVE') {
        expect(saved.notes).toBe('Edited concurrently');
        expect(saved.transaction?.description).toBe(saved.notes);
        expect(await db.transaction.count({ where: { workspaceId } })).toBe(1);
        await voidPayment(operationSet(db), user.id, sale.id, payment.id, {
          reason: 'QA refund',
        });
      } else {
        expect(saved.reversalTransactionId).not.toBeNull();
        expect(await db.transaction.count({ where: { workspaceId } })).toBe(2);
      }
      await voidPayment(operationSet(second), user.id, sale.id, payment.id, {
        reason: 'QA refund replay',
      });
      saved = await db.telegramAdSalePayment.findUniqueOrThrow({
        where: { id: payment.id },
        include: {
          transaction: true,
          reversalTransaction: true,
          allocations: true,
        },
      });
      expect(saved.status).toBe('VOIDED');
      expect(saved.reversalTransaction?.amount.equals(saved.amount)).toBe(true);
      expect(saved.reversalTransaction?.accountId).toBe(account.id);
      expect(saved.reversalTransaction?.currency).toBe('PLN');
      expect(await db.transaction.count({ where: { workspaceId } })).toBe(2);

      const makeReceipt = (suffix: string) =>
        createPayment(operationSet(db), user.id, sale.id, {
          ...dto,
          idempotencyKey: `${marker}:${suffix}`,
        });
      const deletionService = (client: PrismaClient) =>
        new TelegramAdSalePaymentDeletionService(
          client as PrismaService,
          {
            resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
          } as never,
          {
            recalculateAdvertiserStats: () => Promise.resolve(undefined),
          } as never,
        );

      // Delete competes with a payment edit: no restored or orphaned cash and no
      // lost note. Both service reads are explicitly synchronized.
      const deleteReceipt = await makeReceipt('delete');
      const deleteGate = rendezvous();
      const deletion = await Promise.allSettled([
        deletionService(
          withPaymentReadBarrier(db, deleteGate),
        ).deleteActivePayment(user.id, sale.id, deleteReceipt.id, {
          expectedUpdatedAt: deleteReceipt.updatedAt,
        }),
        updatePayment(
          operationSet(withPaymentReadBarrier(second, deleteGate)),
          user.id,
          sale.id,
          deleteReceipt.id,
          {
            notes: 'Note competing with deletion',
            expectedUpdatedAt: deleteReceipt.updatedAt,
          },
        ),
      ]);
      assertSingleCommit(deletion);
      const afterDelete = await db.telegramAdSalePayment.findUnique({
        where: { id: deleteReceipt.id },
        include: { transaction: true },
      });
      if (afterDelete) {
        expect(afterDelete.notes).toBe('Note competing with deletion');
        expect(afterDelete.transaction?.description).toBe(afterDelete.notes);
        await deletionService(db).deleteActivePayment(
          user.id,
          sale.id,
          deleteReceipt.id,
        );
      }
      expect(
        await db.transaction.findUnique({
          where: { id: deleteReceipt.transactionId! },
        }),
      ).toBeNull();

      // Void races an allocation and amount update; the winning version alone
      // determines both linked cash and any reversal.
      const allocationReceipt = await makeReceipt('allocation');
      const allocationGate = rendezvous();
      const allocationRace = await Promise.allSettled([
        voidPayment(
          operationSet(withPaymentReadBarrier(db, allocationGate)),
          user.id,
          sale.id,
          allocationReceipt.id,
          {
            reason: 'Concurrent refund',
            expectedUpdatedAt: allocationReceipt.updatedAt,
          },
        ),
        updatePayment(
          operationSet(withPaymentReadBarrier(second, allocationGate)),
          user.id,
          sale.id,
          allocationReceipt.id,
          {
            amount: 60,
            allocations: [{ placementId: placement.id, amount: 60 }],
            expectedUpdatedAt: allocationReceipt.updatedAt,
          },
        ),
      ]);
      assertSingleCommit(allocationRace);
      const allocationSaved = await db.telegramAdSalePayment.findUniqueOrThrow({
        where: { id: allocationReceipt.id },
        include: {
          transaction: true,
          reversalTransaction: true,
          allocations: true,
        },
      });
      expect(
        allocationSaved.transaction?.amount.equals(allocationSaved.amount),
      ).toBe(true);
      expect(
        allocationSaved.allocations[0].amount.equals(allocationSaved.amount),
      ).toBe(true);
      if (allocationSaved.status === 'VOIDED') {
        expect(allocationSaved.amount.toNumber()).toBe(100);
        expect(
          allocationSaved.reversalTransaction?.amount.equals(
            allocationSaved.amount,
          ),
        ).toBe(true);
      } else {
        expect(allocationSaved.amount.toNumber()).toBe(60);
        expect(allocationSaved.reversalTransactionId).toBeNull();
        await voidPayment(
          operationSet(db),
          user.id,
          sale.id,
          allocationReceipt.id,
          { reason: 'QA cleanup' },
        );
      }

      // Schedule-only placement update and financial amount edit are admitted
      // concurrently. Neither may rewrite paidAt or unrelated placement price.
      const scheduledReceipt = await makeReceipt('schedule');
      const scheduleGate = rendezvous();
      const nextSchedule = new Date('2026-12-04T12:00:00Z');
      const placementOperations: Parameters<typeof updatePlacement>[0] = {
        prisma: second as PrismaService,
        workspace: () => Promise.resolve(workspaceId),
        ensurePlacementBelongsToSale: async (
          workspaceId,
          saleId,
          placementId,
        ) => {
          const current = await second.telegramAdSalePlacement.findFirstOrThrow(
            {
              where: { id: placementId, workspaceId, telegramAdSaleId: saleId },
              include: {
                managedPost: { select: { workspaceId: true, telegramChannelId: true, status: true, scheduledAt: true, scheduleTargetAt: true } }, telegramPost: { select: { workspaceId: true, telegramChannelId: true } },
              },
            },
          );
          await scheduleGate();
          return current;
        },
        mapPlacement: (placement: unknown) =>
          mapPlacement(undefined, placement) as unknown,
        assertPlacementTransition: () => undefined,
        invalidateAvailabilityCache: () => undefined,
        notifyAdDeletionDueWorkChanged: () => undefined,
        notificationProjector: undefined,
        telegramManagedPostMoveRequestService: {} as never,
        telegramManagedPostPublicationService: {} as never,
      };
      const scheduleRace = await Promise.allSettled([
        updatePayment(
          operationSet(withPaymentReadBarrier(db, scheduleGate)),
          user.id,
          sale.id,
          scheduledReceipt.id,
          {
            amount: 80,
            allocations: [{ placementId: placement.id, amount: 80 }],
            expectedUpdatedAt: scheduledReceipt.updatedAt,
          },
        ),
        updatePlacement(placementOperations, user.id, sale.id, placement.id, {
          scheduledAt: nextSchedule.toISOString(),
          agreedPrice: 100,
          currency: 'PLN',
          expectedUpdatedAt: placement.updatedAt.toISOString(),
        }),
      ]);
      expect(scheduleRace[1].status).toBe('fulfilled');
      if (scheduleRace[0].status === 'rejected') {
        expect(scheduleRace[0].reason).toBeInstanceOf(ConflictException);
        await updatePayment(
          operationSet(db),
          user.id,
          sale.id,
          scheduledReceipt.id,
          {
            amount: 80,
            allocations: [{ placementId: placement.id, amount: 80 }],
            expectedUpdatedAt: scheduledReceipt.updatedAt,
          },
        );
      }
      const scheduledPayment = await db.telegramAdSalePayment.findUniqueOrThrow(
        {
          where: { id: scheduledReceipt.id },
          include: { transaction: true, allocations: true },
        },
      );
      const scheduledPlacement =
        await db.telegramAdSalePlacement.findUniqueOrThrow({
          where: { id: placement.id },
        });
      expect(scheduledPayment.amount.toNumber()).toBe(80);
      expect(scheduledPayment.allocations[0].amount.toNumber()).toBe(80);
      expect(scheduledPayment.transaction?.amount.toNumber()).toBe(80);
      expect(scheduledPayment.paidAt).toEqual(paidAt);
      expect(scheduledPayment.transaction?.date).toEqual(paidAt);
      expect(scheduledPlacement.scheduledAt).toEqual(nextSchedule);
      expect(scheduledPlacement.agreedPrice.toNumber()).toBe(100);
    } finally {
      await cleanup();
    }
  }, 30_000);
});
