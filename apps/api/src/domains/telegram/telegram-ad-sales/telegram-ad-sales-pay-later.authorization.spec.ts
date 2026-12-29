import { ForbiddenException } from '@nestjs/common';
import { TelegramAdSalesHttpAuthorizationService } from './telegram-ad-sales-http-authorization.service';
import { TelegramAdSalesPaymentsController } from './telegram-ad-sales-payments.controller';
import { TelegramAdSalesController } from './telegram-ad-sales.controller';

const seller = [
  'adSales.sales.view',
  'adSales.sales.create',
  'adSales.sales.editOwn',
];
const accounts = [
  { id: 'mine', workspaceId: 'workspace', assignedMemberId: 'member' },
  { id: 'shared', workspaceId: 'workspace', assignedMemberId: null },
  { id: 'foreign', workspaceId: 'other', assignedMemberId: null },
];

/** The real controllers and permission checks; the services behind them only record that they were reached. */
function as(permissions: string[]) {
  const access = { workspaceId: 'workspace', memberId: 'member' };
  const can = (key: string) => permissions.includes(key);
  const matches = (row: object, where: object) =>
    Object.entries(where).every(
      ([key, value]) => (row as Record<string, unknown>)[key] === value,
    );
  const findIn =
    (rows: object[]) =>
    ({ where }: { where: object }) =>
      Promise.resolve(rows.find((row) => matches(row, where)) ?? null);
  const authorization = new TelegramAdSalesHttpAuthorizationService(
    {
      account: { findFirst: findIn(accounts) },
      telegramAdSale: {
        findFirst: findIn([
          {
            id: 'sale',
            workspaceId: 'workspace',
            assignedMemberId: 'member',
            expectedAccountId: 'shared',
          },
        ]),
      },
    } as never,
    {
      require: (_user: string, key: string) =>
        can(key)
          ? Promise.resolve(access)
          : Promise.reject(new ForbiddenException(key)),
      can: (_user: string, key: string) => Promise.resolve(can(key)),
      scope: (_user: string, own: string, any: string) => {
        if (can(any)) return Promise.resolve({});
        return can(own)
          ? Promise.resolve({ assignedMemberId: 'member' })
          : Promise.reject(new ForbiddenException());
      },
    } as never,
  );
  const reached = jest.fn(() => Promise.resolve('done'));
  const none = {} as never;
  const sales = { updateSale: reached, createPayment: reached } as never;
  const controller = new TelegramAdSalesController(
    sales,
    none,
    { create: reached, createWorkflow: reached } as never,
    { save: reached } as never,
    none,
    {
      stream: (_res: unknown, { action }: { action: () => unknown }) =>
        action(),
    } as never,
    authorization,
    none,
    { admit: reached } as never,
  );
  const payments = new TelegramAdSalesPaymentsController(
    sales,
    none,
    authorization,
  );
  const user = { sub: 'user' } as never;
  return {
    reached,
    checkout: (dto: object) =>
      controller.createPaidReservedSale(user, dto as never),
    'checkout-workflow': (dto: object) =>
      controller.createPaidReservedSaleWorkflow(user, dto as never, none),
    'checkout-jobs': (dto: object) =>
      controller.admitCheckout(user, 'key', dto as never),
    PATCH: (expectedAccountId: string | null) =>
      controller.updateSale(user, 'sale', { expectedAccountId }),
    'edit-workflow': (expectedAccountId: string | null) =>
      controller.saveSaleWorkflow(
        user,
        'sale',
        { sale: { expectedAccountId }, placements: [], payments: [] },
        none,
      ),
    pay: (amount: number) =>
      payments.createPayment(user, 'sale', { amount } as never),
  };
}

const payment = { accountId: 'shared', amount: 400, currency: 'UAH' };

describe.each(['checkout', 'checkout-jobs', 'checkout-workflow'] as const)(
  'who may record a deal paid later: %s (#9888)',
  (route) => {
    it('lets a member who may only create deals record one without money', async () => {
      const f = as(seller);
      await expect(f[route]({ paymentLater: true })).resolves.toBe('done');
      await expect(as([])[route]({ paymentLater: true })).rejects.toThrow(
        ForbiddenException,
      );
    });

    it.each([
      ['the whole payment', { payment }],
      ['a part of it', { payment: { ...payment, amount: 1 } }],
      ['neither a payment nor a reason for its absence', {}],
      ['«оплата позже» with a payment', { paymentLater: true, payment }],
      ['«бесплатно» with a payment', { financeSkipped: true, payment }],
      ['a leads deal with a payment', { dealKind: 'LEADS', payment }],
    ])(
      'needs the right to record payments for %s',
      async (_case, dto: object) => {
        const f = as(seller);
        await expect(f[route](dto)).rejects.toThrow(
          'adSales.sales.registerPayment',
        );
        expect(f.reached).not.toHaveBeenCalled();
        await expect(
          as([...seller, 'adSales.sales.registerPayment'])[route](dto),
        ).resolves.toBe('done');
      },
    );

    it('takes an account only from a member who may see it', async () => {
      const later = (expectedAccountId: string) => ({
        paymentLater: true,
        expectedAccountId,
      });
      const f = as(seller);
      await expect(f[route](later('shared'))).rejects.toThrow('finance.view');
      const own = as([...seller, 'finance.view', 'finance.editOwn']);
      await expect(own[route](later('shared'))).rejects.toThrow(
        'Account not found',
      );
      expect(own.reached).not.toHaveBeenCalled();
      await expect(own[route](later('mine'))).resolves.toBe('done');
      const all = as([...seller, 'finance.view']);
      await expect(all[route](later('shared'))).resolves.toBe('done');
      await expect(all[route](later('foreign'))).rejects.toThrow(
        'Account not found',
      );
    });
  },
);

it.each(['PATCH', 'edit-workflow'] as const)(
  'changes the expected account only to one the member may see: %s (#9888)',
  async (route) => {
    const f = as(seller);
    await expect(f[route]('mine')).rejects.toThrow('finance.view');
    expect(f.reached).not.toHaveBeenCalled();
    // The one the deal already has comes back with an ordinary save; removing it names no account.
    await expect(f[route]('shared')).resolves.toBe('done');
    await expect(f[route](null)).resolves.toBe('done');
    await expect(as([...seller, 'finance.view'])[route]('mine')).resolves.toBe(
      'done',
    );
  },
);

it.each([400, 1])(
  'still needs the right to record payments for a later payment of %s (#9888)',
  async (amount) => {
    const f = as(seller);
    await expect(f.pay(amount)).rejects.toThrow(
      'adSales.sales.registerPayment',
    );
    expect(f.reached).not.toHaveBeenCalled();
    await expect(
      as([...seller, 'adSales.sales.registerPayment']).pay(amount),
    ).resolves.toBe('done');
  },
);
