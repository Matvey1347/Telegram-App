import { randomUUID } from 'node:crypto';
import {
  AD_SALE_CHECKOUT_KEY_USED,
  type TelegramAdSale,
} from '@telegram-system/shared';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, TelegramAdPricingMode } from '@prisma/client';
import { testPrismaClient } from '@api/test-support/test-prisma-client';
import type { CreateTelegramAdSaleCheckoutDto } from './dto';
import { TelegramAdSalesCheckoutService } from './telegram-ad-sales-checkout.service';
import { createPayment } from './telegram-ad-sales-payments';
import { payLeads } from './telegram-ad-sales-lead-payments';
import { TelegramAdSalesService } from './telegram-ad-sales.service';

const connectionString = process.env.AD_SALES_TEST_DATABASE_URL;
const integration = connectionString ? describe : describe.skip;

integration('«Оплата будет позже» in PostgreSQL (#9888)', () => {
  let db: PrismaClient;

  beforeAll(() => {
    const url = new URL(connectionString!);
    if (
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      !/^\/ad_sales_qa_[a-zA-Z0-9_]+$/.test(url.pathname)
    )
      throw new Error(
        'Pay-later integration requires an explicitly named localhost ad_sales_qa_* scratch database',
      );
    db = testPrismaClient({ adapter: new PrismaPg({ connectionString }) });
  });
  afterAll(() => db?.$disconnect());

  const cleanups: (() => Promise<unknown>)[] = [];
  afterEach(async () => {
    for (const cleanup of cleanups.splice(0)) await cleanup();
  });

  /** The real checkout, sales and payment code over the database; only the rates are replaced. */
  async function fixture() {
    const user = await db.user.create({
      data: {
        email: `pay-later-qa-${randomUUID()}@example.invalid`,
        passwordHash: 'fixture',
        name: 'Synthetic QA',
      },
    });
    const workspaces = await Promise.all(
      ['Pay later QA', 'Another workspace'].map((name) =>
        db.workspace.create({
          data: { name, primaryCurrency: 'UAH', timezone: 'Europe/Warsaw' },
        }),
      ),
    );
    const [{ id: workspaceId }, { id: otherWorkspaceId }] = workspaces;
    cleanups.push(async () => {
      await db.telegramAdSalePayment.deleteMany({ where: { workspaceId } });
      await db.transaction.deleteMany({ where: { workspaceId } });
      for (const { id } of workspaces)
        await db.workspace.delete({ where: { id } });
      await db.user.delete({ where: { id: user.id } });
    });
    const { id: assignedMemberId } = await db.workspaceMember.create({
      data: { workspaceId, userId: user.id, role: 'owner' },
    });
    const account = (id: string, name: string, currency = 'UAH') =>
      db.account.create({ data: { workspaceId: id, name, currency } });
    const [cash, card, dollars, foreign] = await Promise.all([
      account(workspaceId, 'QA cash'),
      account(workspaceId, 'QA card'),
      account(workspaceId, 'QA dollars', 'USD'),
      account(otherWorkspaceId, 'Not ours'),
    ]);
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
    const none = {} as never;
    const workspace = {
      resolveWorkspaceIdForUser: () => Promise.resolve(workspaceId),
      resolveAssignedMemberId: () =>
        Promise.resolve({ workspaceId, assignedMemberId }),
    } as never;
    const rates = { getRate: () => Promise.resolve(1) } as never;
    const categories = {
      ensureSystemCategories: () => Promise.resolve(),
    } as never;
    const cache = {
      clearByPrefix: () => undefined,
      clearWorkspacePath: () => undefined,
    } as never;
    // Only the five services this flow touches are real or replaced; the rest are never called.
    const SalesService = TelegramAdSalesService as unknown as new (
      ...services: unknown[]
    ) => TelegramAdSalesService;
    const sales = new SalesService(
      db,
      workspace,
      none,
      cache,
      rates,
      categories,
      ...Array<never>(11).fill(none),
    );
    const checkout = new TelegramAdSalesCheckoutService(
      db as never,
      workspace,
      rates,
      categories,
      none,
      cache,
      sales,
    );
    const key = randomUUID();
    const scheduledAt = new Date(Date.now() + 86_400_000).toISOString();
    const later = (
      patch: Partial<CreateTelegramAdSaleCheckoutDto> = {},
    ): CreateTelegramAdSaleCheckoutDto =>
      ({
        advertiserName: 'Synthetic client',
        settlementCurrency: 'UAH',
        paymentLater: true,
        expectedAccountId: card.id,
        idempotencyKey: key,
        placements: [
          {
            telegramChannelId: channel.id,
            scheduledAt,
            timezone: 'Europe/Warsaw',
            pricingMode: TelegramAdPricingMode.MANUAL,
            agreedPrice: 400,
            expectedViews: 100,
            recommendedPrice: 400,
            minimumPrice: 0,
            currency: 'UAH',
          },
        ],
        ...patch,
      }) as CreateTelegramAdSaleCheckoutDto;
    const operations = (sales as unknown as { operations: never }).operations;
    return {
      key,
      userId: user.id,
      operations,
      accounts: { cash, card, dollars, foreign },
      later,
      send: (request = later()) => checkout.create(user.id, request),
      read: (id: string) =>
        sales.getSale(user.id, id) as Promise<TelegramAdSale>,
      update: (
        id: string,
        expectedAccountId: string | null | undefined,
        settlementCurrency?: string,
      ) =>
        sales.updateSale(user.id, id, {
          expectedAccountId,
          settlementCurrency,
        }) as Promise<TelegramAdSale>,
      pay: (
        saleId: string,
        placementId: string,
        accountId: string,
        idempotencyKey = `payment-${key}`,
      ) =>
        createPayment(operations, user.id, saleId, {
          accountId,
          amount: 400,
          currency: 'UAH',
          paidAt: '2026-12-26T10:00:00.000Z',
          idempotencyKey,
          allocations: [{ placementId, amount: 400 }],
        }),
      /** Deals, payments and money movements of the workspace, and what its accounts hold. */
      written: async () => {
        const where = { where: { workspaceId } };
        const moved = await db.transaction.aggregate({
          ...where,
          _sum: { amount: true },
        });
        return [
          await db.telegramAdSale.count(where),
          await db.telegramAdSalePayment.count(where),
          await db.transaction.count(where),
          Number(moved._sum.amount ?? 0),
        ];
      },
      db,
    };
  }
  const codes = (results: PromiseSettledResult<unknown>[]) =>
    results.flatMap((result) =>
      result.status === 'rejected'
        ? [
            (result.reason as { response?: { code?: string }; status?: number })
              .response?.code ?? (result.reason as { status?: number }).status,
          ]
        : [],
    );

  it('records the deal at its price with no payment and no money movement', async () => {
    const f = await fixture();
    const sale = await f.send();
    expect(sale).toMatchObject({
      financeSkipped: false,
      expectedAccountId: f.accounts.card.id,
      paymentStatus: 'UNPAID',
    });
    expect(Number(sale.totalAgreedAmount)).toBe(400);
    expect(Number(sale.outstandingAmount)).toBe(400);
    expect(Number(sale.totalPaidAmount)).toBe(0);
    expect(await f.written()).toEqual([1, 0, 0, 0]);
  });

  it('creates deferred leads with an indicative price and pays the actual leads only once', async () => {
    const f = await fixture();
    const request = f.later({ dealKind: 'LEADS', leadUnitPrice: 6.5 });
    request.expectedAccountId = undefined;
    request.placements[0].agreedPrice = 0;
    const sale = await f.send(request);
    expect(Number(sale.leadUnitPrice)).toBe(6.5);
    expect(sale.leadCount).toBeNull();
    expect(Number(sale.outstandingAmount)).toBe(0);
    expect(await f.written()).toEqual([1, 0, 0, 0]);
    const payment = {
      accountId: f.accounts.cash.id,
      currency: 'UAH',
      paidAt: '2026-12-26T10:00:00.000Z',
      idempotencyKey: `leads-${f.key}`,
      sales: [{ saleId: sale.id, count: 3 }],
      unitPrice: 6.57,
    };
    await payLeads(f.operations, f.userId, payment);
    await payLeads(f.operations, f.userId, payment);
    const paid = await f.read(sale.id);
    expect(Number(paid.leadUnitPrice)).toBe(6.57);
    expect(paid.leadCount).toBe(3);
    expect(Number(paid.totalAgreedAmount)).toBe(19.71);
    expect(Number(paid.outstandingAmount)).toBe(0);
    expect(await f.written()).toEqual([1, 1, 1, 19.71]);
  });

  it('needs no account at all', async () => {
    const f = await fixture();
    const sale = await f.send(f.later({ expectedAccountId: undefined }));
    expect(sale.expectedAccountId).toBeNull();
    expect(await f.written()).toEqual([1, 0, 0, 0]);
  });

  it('records one deal for a sale sent from four tabs at once', async () => {
    const f = await fixture();
    const results = await Promise.allSettled([1, 2, 3, 4].map(() => f.send()));
    expect(results.some((result) => result.status === 'fulfilled')).toBe(true);
    await f.send();
    expect(await f.written()).toEqual([1, 0, 0, 0]);
  });

  it('writes the money once, when the payment is recorded, and a repeated checkout adds nothing', async () => {
    const f = await fixture();
    const sale = await f.send();
    const placementId = sale.placements[0].id;
    // The expected account is only a suggestion: the payment says where the money came.
    await f.pay(sale.id, placementId, f.accounts.cash.id);
    await f.pay(sale.id, placementId, f.accounts.cash.id);
    expect((await f.send()).id).toBe(sale.id);
    expect(await f.written()).toEqual([1, 1, 1, 400]);
    const paid = await f.read(sale.id);
    expect(paid).toMatchObject({
      paymentStatus: 'PAID',
      financeSkipped: false,
    });
    expect(Number(paid.outstandingAmount)).toBe(0);
    expect(paid.payments?.[0].accountId).toBe(f.accounts.cash.id);
  });

  it('refuses a free deal or a deal paid at once under the key of a deal paid later', async () => {
    const f = await fixture();
    await f.send();
    const plain = {
      ...f.later(),
      paymentLater: undefined,
      expectedAccountId: undefined,
    };
    const paidAtOnce = {
      ...plain,
      idempotencyKey: undefined,
      payment: {
        accountId: f.accounts.cash.id,
        amount: 400,
        currency: 'UAH',
        paidAt: '2026-12-24T10:00:00.000Z',
        idempotencyKey: f.key,
      },
    };
    const free = {
      ...plain,
      financeSkipped: true,
      placements: plain.placements.map((item) => ({ ...item, agreedPrice: 0 })),
    };
    const results = await Promise.allSettled([
      f.send(paidAtOnce as CreateTelegramAdSaleCheckoutDto),
      f.send(free as CreateTelegramAdSaleCheckoutDto),
    ]);
    expect(codes(results)).toEqual(Array(2).fill(AD_SALE_CHECKOUT_KEY_USED));
    expect(await f.written()).toEqual([1, 0, 0, 0]);
  });

  it('refuses an account of another workspace, an archived one and another currency, and writes nothing', async () => {
    const f = await fixture();
    await f.db.account.update({
      where: { id: f.accounts.cash.id },
      data: { isActive: false },
    });
    const results = await Promise.allSettled(
      [f.accounts.foreign.id, f.accounts.cash.id, f.accounts.dollars.id].map(
        (expectedAccountId) => f.send(f.later({ expectedAccountId })),
      ),
    );
    expect(codes(results)).toEqual([404, 404, 400]);
    expect(await f.written()).toEqual([0, 0, 0, 0]);
  });

  it('lets the account be changed and cleared, and survives its archiving and deletion', async () => {
    const f = await fixture();
    const sale = await f.send();
    expect(
      (await f.update(sale.id, f.accounts.cash.id)).expectedAccountId,
    ).toBe(f.accounts.cash.id);
    const refused = await Promise.allSettled([
      f.update(sale.id, f.accounts.foreign.id),
      f.update(sale.id, f.accounts.dollars.id),
    ]);
    expect(codes(refused)).toEqual([404, 400]);
    await f.db.account.update({
      where: { id: f.accounts.cash.id },
      data: { isActive: false },
    });
    expect((await f.read(sale.id)).expectedAccountId).toBe(f.accounts.cash.id);
    await f.db.account.delete({ where: { id: f.accounts.cash.id } });
    const orphaned = await f.read(sale.id);
    expect(orphaned).toMatchObject({ id: sale.id, paymentStatus: 'UNPAID' });
    expect((await f.update(sale.id, null)).expectedAccountId).toBeNull();
    expect(await f.written()).toEqual([1, 0, 0, 0]);
  });

  it('drops the account of the old currency when the currency changes, and takes a new one with it', async () => {
    const f = await fixture();
    const sale = await f.send();
    const { card, dollars } = f.accounts;
    expect((await f.update(sale.id, undefined, 'UAH')).expectedAccountId).toBe(
      card.id,
    );
    expect(await f.update(sale.id, undefined, 'USD')).toMatchObject({
      settlementCurrency: 'USD',
      expectedAccountId: null,
    });
    await f.update(sale.id, card.id, 'UAH');
    expect(await f.update(sale.id, dollars.id, 'USD')).toMatchObject({
      settlementCurrency: 'USD',
      expectedAccountId: dollars.id,
    });
    const refused = await Promise.allSettled([
      f.update(sale.id, dollars.id, 'UAH'),
    ]);
    expect(codes(refused)).toEqual([400]);
    expect((await f.read(sale.id)).settlementCurrency).toBe('USD');
  });

  it('refuses a deal paid later whose placements are in another currency, and writes nothing', async () => {
    const f = await fixture();
    const [placement] = f.later().placements;
    const results = await Promise.allSettled([
      f.send(f.later({ placements: [{ ...placement, currency: 'USD' }] })),
    ]);
    expect(codes(results)).toEqual([400]);
    expect(await f.written()).toEqual([0, 0, 0, 0]);
  });

  it('keeps the checkout key for the checkout: a later payment cannot take it', async () => {
    const f = await fixture();
    const sale = await f.send();
    const results = await Promise.allSettled([
      f.pay(sale.id, sale.placements[0].id, f.accounts.cash.id, f.key),
    ]);
    expect(codes(results)).toEqual([409]);
    expect((await f.send()).id).toBe(sale.id);
    expect(await f.written()).toEqual([1, 0, 0, 0]);
  });
});
