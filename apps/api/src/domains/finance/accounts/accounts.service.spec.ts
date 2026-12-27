import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { CreateAccountDto } from './dto';
import { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { AccountsService } from './accounts.service';

describe('AccountsService', () => {
  const prisma = {
    account: {
      findMany: jest.fn(),
      count: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    workspace: { findUniqueOrThrow: jest.fn() },
    transaction: { groupBy: jest.fn() },
    transfer: { groupBy: jest.fn() },
    transactionCategory: { findUniqueOrThrow: jest.fn() },
    $transaction: jest.fn(),
  };
  const workspaceService = {
    resolveWorkspaceIdForUser: jest.fn(),
    resolveAssignedMemberId: jest.fn(),
  };
  const conversion = { convertCurrency: jest.fn(), getRate: jest.fn(), prepareRateSource: jest.fn() };
  const categories = { ensureSystemCategories: jest.fn() };
  const authorization = {
    require: jest.fn(),
    can: jest.fn(),
    requireOwnOrAny: jest.fn(),
  };
  let service: AccountsService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new AccountsService(
      prisma as never,
      workspaceService as never,
      conversion as never,
      categories as never,
      authorization as never,
    );
    authorization.require.mockResolvedValue({
      workspaceId: 'workspace-1',
      memberId: 'member-1',
    });
    authorization.can.mockResolvedValue(false);
    prisma.account.findMany.mockResolvedValue([]);
    prisma.account.count.mockResolvedValue(0);
    prisma.$transaction.mockImplementation(
      (operations: Promise<unknown>[] | ((tx: unknown) => unknown)) =>
        typeof operations === 'function'
          ? operations(prisma)
          : Promise.all(operations),
    );
    prisma.workspace.findUniqueOrThrow.mockResolvedValue({
      primaryCurrency: 'UAH',
      secondaryCurrency: 'USD',
    });
    prisma.transaction.groupBy.mockResolvedValue([]);
    prisma.transfer.groupBy.mockResolvedValue([]);
    conversion.getRate.mockResolvedValue(40);
    categories.ensureSystemCategories.mockResolvedValue(undefined);
  });

  it('rejects a negative opening balance in the create request', () => {
    const dto = plainToInstance(CreateAccountDto, {
      name: 'Cash',
      currency: 'USD',
      initialBalance: -1,
    });
    expect(validateSync(dto).map((error) => error.property)).toEqual([
      'initialBalance',
    ]);
  });

  it.each([
    { initialBalance: 100, assignedMemberId: null },
    { initialBalance: -1, assignedMemberId: 'member-1' },
  ])('rejects invalid opening funding before writes: %j', async (funding) => {
    workspaceService.resolveAssignedMemberId.mockResolvedValue({
      workspaceId: 'workspace-1',
      assignedMemberId: funding.assignedMemberId,
    });
    await expect(
      service.create('user-1', { name: 'Cash', currency: 'USD', ...funding }),
    ).rejects.toThrow(BadRequestException);
    expect(categories.ensureSystemCategories).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    { initialBalance: 0, assignedMemberId: null, count: 0 },
    { initialBalance: 100, assignedMemberId: 'member-1', count: 1 },
  ])(
    'records the opening contribution exactly once when funded: %j',
    async ({ initialBalance, assignedMemberId, count }) => {
      workspaceService.resolveAssignedMemberId.mockResolvedValue({
        workspaceId: 'workspace-1',
        assignedMemberId,
      });
      prisma.transactionCategory.findUniqueOrThrow.mockResolvedValue({
        id: 'investment-category',
        name: 'Investment',
      });
      const tx = {
        account: { create: jest.fn().mockResolvedValue({ id: 'cash' }) },
        transaction: {
          create: jest
            .fn()
            .mockResolvedValue({ id: 'income', date: new Date() }),
        },
        investment: { create: jest.fn<void, [unknown]>() },
      };
      prisma.$transaction.mockImplementationOnce(
        (run: (db: typeof tx) => unknown) => run(tx),
      );
      await service.create('user-1', {
        name: 'Cash',
        currency: 'USD',
        initialBalance,
        assignedMemberId,
      });
      expect(tx.account.create).toHaveBeenCalledTimes(1);
      expect(tx.transaction.create).toHaveBeenCalledTimes(count);
      expect(tx.investment.create).toHaveBeenCalledTimes(count);
      if (count) {
        expect(tx.investment.create.mock.calls[0][0]).toMatchObject({
          data: {
            amount: 100,
            workspaceMemberId: 'member-1',
            transactionId: 'income',
          },
        });
      }
    },
  );

  it('loads only the current member’s active accounts for the My accounts tab', async () => {
    await service.findAll('user-1', { scope: 'mine' });

    expect(prisma.account.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: 'workspace-1',
          assignedMemberId: 'member-1',
          isActive: true,
          deletedAt: null,
        }),
      }),
    );
  });

  it("totals all matching accounts in their native currencies, independent of pagination", async () => {
    prisma.account.findMany.mockResolvedValue([
      { id: 'pln-card', currency: 'PLN', initialBalance: 30 },
      { id: 'pln-cash', currency: 'PLN', initialBalance: 2 },
      { id: 'uah-account', currency: 'UAH', initialBalance: 120 },
    ]);
    prisma.transaction.groupBy.mockResolvedValue([
      { accountId: 'pln-card', type: 'expense', _sum: { amount: 5 }, _count: { _all: 1 } },
      { accountId: 'uah-account', type: 'income', _sum: { amount: 70 }, _count: { _all: 1 } },
    ]);
    prisma.transfer.groupBy
      .mockResolvedValueOnce([{ fromAccountId: 'pln-card', _sum: { fromAmount: 4 } }])
      .mockResolvedValueOnce([{ toAccountId: 'uah-account', _sum: { toAmount: 45 } }]);

    await expect(service.balances('user-1', { scope: 'mine', page: 2, pageSize: 1 })).resolves.toEqual([
      { currency: 'PLN', balance: 23 },
      { currency: 'UAH', balance: 235 },
    ]);
    expect(prisma.account.findMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ workspaceId: 'workspace-1', assignedMemberId: 'member-1', isActive: true, deletedAt: null }),
      select: { id: true, currency: true, initialBalance: true },
    });
    expect(conversion.convertCurrency).not.toHaveBeenCalled();
  });

  it('shows a zero balance for income 0.3, expense 0.2 and transfer 0.1 out', async () => {
    const account = { id: 'a1', name: 'Cash', currency: 'USD', initialBalance: new Prisma.Decimal(0), isActive: true, createdAt: new Date(), updatedAt: new Date() };
    prisma.account.findMany.mockResolvedValue([account]);
    prisma.account.count.mockResolvedValue(1);
    const mockLedger = () => {
      prisma.transaction.groupBy.mockResolvedValue([
        { accountId: 'a1', type: 'income', _sum: { amount: new Prisma.Decimal('0.3') }, _count: { _all: 1 } },
        { accountId: 'a1', type: 'expense', _sum: { amount: new Prisma.Decimal('0.2') }, _count: { _all: 1 } },
      ]);
      prisma.transfer.groupBy
        .mockResolvedValueOnce([{ fromAccountId: 'a1', _sum: { fromAmount: new Prisma.Decimal('0.1') } }])
        .mockResolvedValueOnce([]);
    };
    mockLedger();
    const card = (await service.findAll('user-1', {})).items[0];
    expect(card.balance).toBe(0);
    expect(card.calculatedBalance).toBe(0);
    expect(card.transactionStats.delta).toBe(0);
    mockLedger();
    await expect(service.balances('user-1', {})).resolves.toEqual([{ currency: 'USD', balance: 0 }]);
  });

  it("skips ledger aggregation when the visible scope has no accounts", async () => {
    await expect(service.balances('user-1', { scope: 'mine' })).resolves.toEqual([]);
    expect(prisma.transaction.groupBy).not.toHaveBeenCalled();
    expect(prisma.transfer.groupBy).not.toHaveBeenCalled();
  });

  it('refreshes stale zloty and missing dollar quotes together for a single hryvnia total', async () => {
    prisma.account.findMany.mockResolvedValue([
      { id: 'card', currency: 'PLN', initialBalance: 531.11 },
      { id: 'cash', currency: 'UAH', initialBalance: 17282.88 },
      { id: 'wallet', currency: 'USD', initialBalance: 2 },
    ]);
    const quote = (targetCurrency: string, rate: number, date = new Date()) =>
      ({ baseCurrency: 'EUR', targetCurrency, rate, date });
    const stale = [quote('PLN', 5, new Date(0)), quote('UAH', 48)];
    const fresh = [quote('PLN', 4), quote('UAH', 48), quote('USD', 1.2)];
    const db = { $queryRaw: jest.fn().mockResolvedValueOnce(stale).mockResolvedValue(fresh) };
    const provider = { ensureCurrentRates: jest.fn().mockResolvedValue(2) };
    const rates = new CurrencyConversionService(db as never, provider as never);
    const accounts = new AccountsService(prisma as never, workspaceService as never, rates,
      categories as never, authorization as never);
    const query = { displayCurrency: 'UAH', ratePolicy: 'refresh' } as const;

    await expect(accounts.balances('user-1', query)).resolves.toEqual([{ currency: 'UAH', balance: 23736.2 }]);
    const cards = await accounts.findAll('user-1', query);
    expect(cards.items[0].displayBalance).toEqual({ currency: 'UAH', amount: '6373.32' });
    expect(provider.ensureCurrentRates).toHaveBeenCalledTimes(1);
    expect(provider.ensureCurrentRates).toHaveBeenCalledWith(expect.objectContaining({ currencies: ['PLN', 'UAH', 'USD'] }));
  });

  it('uses the stored rates for cards and totals and preserves a marked original subtotal', async () => {
    prisma.account.findMany.mockResolvedValue([
      { id: 'foreign-card', currency: 'USD', initialBalance: -10 },
      { id: 'local-card', currency: 'UAH', initialBalance: 700 },
      { id: 'unknown-cash', currency: 'EUR', initialBalance: 5 },
    ]);
    conversion.prepareRateSource.mockResolvedValue({ getRate: (from: string) => from === 'USD' ? 41 : null });

    await expect(service.balances('user-1', { displayCurrency: 'UAH' })).resolves.toEqual([
      { currency: 'EUR', balance: 5, rateUnavailable: true },
      { currency: 'UAH', balance: 290 },
    ]);
    const cards = await service.findAll('user-1', { displayCurrency: 'UAH' });
    expect(cards.items[0].displayBalance).toEqual({ currency: 'UAH', amount: '-410' });
    expect(cards.items[2].displayBalance).toEqual({ currency: 'EUR', amount: '5', rateUnavailable: true });
    expect(conversion.prepareRateSource).toHaveBeenCalledTimes(2);
    expect(conversion.prepareRateSource).toHaveBeenCalledWith('workspace-1', undefined, { refreshMissing: false });
    expect(conversion.convertCurrency).not.toHaveBeenCalled();
  });

  it('loads archived accounts without treating them as deleted', async () => {
    await service.findAll('user-1', { scope: 'archived' });

    expect(prisma.account.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ isActive: false, deletedAt: null }),
      }),
    );
  });

  it('loads unassigned system accounts in the System tab', async () => {
    await service.findAll('user-1', { scope: 'system' });

    expect(prisma.account.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: 'workspace-1',
          isSystem: true,
          assignedMemberId: null,
          isActive: true,
          deletedAt: null,
        }),
      }),
    );
  });

  it('archives instead of deleting an account so its financial history remains', async () => {
    workspaceService.resolveWorkspaceIdForUser.mockResolvedValue('workspace-1');
    prisma.account.findFirst.mockResolvedValue({
      id: 'account-1',
      workspaceId: 'workspace-1',
    });
    prisma.account.update.mockResolvedValue({
      id: 'account-1',
      isActive: false,
    });

    await service.remove('user-1', 'account-1');

    expect(prisma.account.update).toHaveBeenCalledWith({
      where: { id: 'account-1' },
      data: { isActive: false, deletedAt: null },
    });
  });

  it('adds an auditable opening investment when an existing account is funded', async () => {
    workspaceService.resolveWorkspaceIdForUser.mockResolvedValue('workspace-1');
    prisma.account.findFirst.mockResolvedValue({
      id: 'account-1',
      workspaceId: 'workspace-1',
      currency: 'USD',
      assignedMemberId: 'member-1',
    });
    authorization.requireOwnOrAny.mockResolvedValue(undefined);
    prisma.transactionCategory.findUniqueOrThrow.mockResolvedValue({
      id: 'investment-category',
      name: 'Investment',
    });
    const tx = {
      account: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ currency: 'USD', assignedMemberId: 'member-1' }),
        update: jest.fn().mockResolvedValue({ id: 'account-1' }),
      },
      transaction: {
        create: jest.fn().mockResolvedValue({
          id: 'transaction-1',
          date: new Date('2026-10-07T00:00:00.000Z'),
        }),
      },
      investment: { create: jest.fn().mockResolvedValue({}) },
    };
    prisma.$transaction.mockImplementation(
      (callback: (client: typeof tx) => unknown) => callback(tx),
    );

    await service.update('user-1', 'account-1', { initialBalance: 250 });

    expect(tx.transaction.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          accountId: 'account-1',
          amount: 250,
          currency: 'USD',
          memberId: 'member-1',
          description: 'Opening investment',
        }),
      }),
    );
    expect(tx.investment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ transactionId: 'transaction-1' }),
      }),
    );
  });
  it('rejects changing the currency of an account with advertising payment history', async () => {
    workspaceService.resolveWorkspaceIdForUser.mockResolvedValue('workspace-1');
    prisma.account.findFirst.mockResolvedValue({
      id: 'account-1',
      workspaceId: 'workspace-1',
      currency: 'USD',
    });
    const tx = {
      $queryRaw: jest
        .fn()
        .mockResolvedValue([{ currency: 'USD', initialBalance: 0 }]),
      transaction: { findFirst: jest.fn().mockResolvedValue(null) },
      transfer: { findFirst: jest.fn().mockResolvedValue(null) },
      telegramAdSalePayment: {
        findFirst: jest.fn().mockResolvedValue({ id: 'payment-1' }),
      },
      account: {
        findFirst: jest.fn().mockResolvedValue({ currency: 'USD' }),
        update: jest.fn(),
      },
    };
    prisma.$transaction.mockImplementation(
      (callback: (client: typeof tx) => unknown) => callback(tx),
    );
    await expect(
      service.update('user-1', 'account-1', { currency: 'PLN' }),
    ).rejects.toThrow('movement history');
    expect(tx.telegramAdSalePayment.findFirst).toHaveBeenCalledWith({
      where: { workspaceId: 'workspace-1', accountId: 'account-1' },
      select: { id: true },
    });
    expect(tx.account.update).not.toHaveBeenCalled();
  });
  it('rejects a stale equal-currency payload after a competing currency edit', async () => {
    workspaceService.resolveWorkspaceIdForUser.mockResolvedValue('workspace-1');
    prisma.account.findFirst.mockResolvedValue({
      id: 'account-1',
      workspaceId: 'workspace-1',
      currency: 'USD',
    });
    const tx = {
      $queryRaw: jest
        .fn()
        .mockResolvedValue([{ currency: 'PLN', initialBalance: 0 }]),
      transaction: { findFirst: jest.fn().mockResolvedValue(null) },
      transfer: { findFirst: jest.fn().mockResolvedValue(null) },
      telegramAdSalePayment: { findFirst: jest.fn().mockResolvedValue(null) },
      account: {
        findFirst: jest.fn().mockResolvedValue({ currency: 'PLN' }),
        update: jest.fn(),
      },
    };
    prisma.$transaction.mockImplementation(
      (callback: (client: typeof tx) => unknown) => callback(tx),
    );
    await expect(
      service.update('user-1', 'account-1', { currency: 'USD' }),
    ).rejects.toThrow('Account changed before financial update');
    expect(tx.account.update).not.toHaveBeenCalled();
  });
});
