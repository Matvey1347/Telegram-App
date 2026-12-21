import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { CreateAccountDto } from './dto';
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
    prisma.$transaction.mockImplementation((operations: Promise<unknown>[] | ((tx: unknown) => unknown)) =>
      typeof operations === 'function' ? operations(prisma) : Promise.all(operations),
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

  it("skips ledger aggregation when the visible scope has no accounts", async () => {
    await expect(service.balances('user-1', { scope: 'mine' })).resolves.toEqual([]);
    expect(prisma.transaction.groupBy).not.toHaveBeenCalled();
    expect(prisma.transfer.groupBy).not.toHaveBeenCalled();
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

  describe('page rate source without displayCurrency', () => {
    const accountsOf = (n: number, currency: string) =>
      Array.from({ length: n }, (_, i) => ({ id: `acc-${i}`, currency, initialBalance: 10 }));
    const source = (rates: Record<string, number>) => ({
      convertCurrency: jest.fn(async (amount: number, from: string) =>
        rates[from] == null ? null : amount * rates[from]),
    });

    it.each([[0], [1], [20]])('loads rates once for %i USD accounts (PLN primary)', async (n) => {
      prisma.workspace.findUniqueOrThrow.mockResolvedValue({ primaryCurrency: 'PLN', secondaryCurrency: 'EUR' });
      prisma.account.findMany.mockResolvedValue(accountsOf(n, 'USD'));
      const rates = source({ USD: 4 });
      conversion.prepareRateSource.mockResolvedValue(rates);
      const page = await service.findAll('user-1', {});
      expect(conversion.prepareRateSource).toHaveBeenCalledTimes(n ? 1 : 0);
      expect(conversion.convertCurrency).not.toHaveBeenCalled();
      expect(page.items.every((i) => i.convertedBalance === 40)).toBe(true);
    });

    it('does not load rates when every account already is in the target currency', async () => {
      prisma.workspace.findUniqueOrThrow.mockResolvedValue({ primaryCurrency: 'PLN', secondaryCurrency: 'EUR' });
      prisma.account.findMany.mockResolvedValue([...accountsOf(3, 'PLN'), ...accountsOf(2, 'EUR')]);
      conversion.prepareRateSource.mockResolvedValue(source({ EUR: 4.3 }));
      const page = await service.findAll('user-1', {});
      expect(page.items.map((i) => i.convertedCurrency)).toEqual(['EUR', 'EUR', 'EUR', 'PLN', 'PLN']);
      expect(conversion.prepareRateSource).toHaveBeenCalledTimes(1); // PLN -> EUR for the PLN accounts
    });

    it('returns null for a missing rate and converts the secondary currency from the same source', async () => {
      prisma.workspace.findUniqueOrThrow.mockResolvedValue({ primaryCurrency: 'PLN', secondaryCurrency: 'EUR' });
      prisma.account.findMany.mockResolvedValue([
        { id: 'a', currency: 'USD', initialBalance: 1 },
        { id: 'b', currency: 'PLN', initialBalance: 5 },
        { id: 'c', currency: 'CHF', initialBalance: 2 },
      ]);
      conversion.prepareRateSource.mockResolvedValue(source({ USD: 4, PLN: 0.2 }));
      const page = await service.findAll('user-1', {});
      expect(page.items.map((i) => i.convertedBalance)).toEqual([4, 1, null]);
      expect(conversion.prepareRateSource).toHaveBeenCalledTimes(1);
    });
  });

  it('reads the three ledger aggregates in one RepeatableRead snapshot', async () => {
    prisma.account.findMany.mockResolvedValue([{ id: 'a', currency: 'USD', initialBalance: 1 }]);
    await service.balances('user-1', {});
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: 'RepeatableRead' });
    expect(prisma.transaction.groupBy).toHaveBeenCalledTimes(1);
    expect(prisma.transfer.groupBy).toHaveBeenCalledTimes(2);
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
