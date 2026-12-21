import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { CreateTransactionDto, UpdateTransactionDto } from './dto';
import { TransactionInvestmentSyncService } from './transaction-investment-sync.service';
import { TransactionsService } from './transactions.service';

const category = { id: 'cat-1', type: 'income', key: 'other', name: 'Other' };
const date = new Date('2026-12-01T00:00:00.000Z');

function makeService(
  accountCurrency = 'USD',
  primaryCurrency = 'UAH',
  policyCategory = category,
) {
  const existing = {
    id: 'tx-1',
    workspaceId: 'ws-1',
    accountId: 'account-1',
    type: 'income',
    amount: 100,
    currency: 'USD',
    exchangeRateToPrimary: 40,
    amountInPrimaryCurrency: 4000,
    date,
    categoryId: 'cat-1',
    category: 'Other',
    memberId: null,
    memberCompensationSettlement: null,
    telegramAdSalePayment: null,
    telegramAdSalePaymentReversal: null,
    categoryRef: { key: 'other' },
    investment: null,
  };
  const prisma = {
    workspace: { findUnique: jest.fn().mockResolvedValue({ primaryCurrency }) },
    account: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ id: 'account-1', currency: accountCurrency }),
    },
    transactionCategory: { findFirst: jest.fn().mockResolvedValue(category) },
    transaction: {
      findFirst: jest.fn().mockResolvedValue(existing),
      create: jest.fn().mockResolvedValue({ id: 'tx-1' }),
      update: jest.fn().mockResolvedValue({ id: 'tx-1' }),
    },
    $queryRaw: jest.fn().mockResolvedValue([]),
    $executeRaw: jest.fn(),
    $executeRawUnsafe: jest.fn().mockResolvedValue(0),
    $transaction: jest
      .fn()
      .mockImplementation((cb: (c: never) => Promise<unknown>) =>
        cb(prisma as never),
      ),
  };
  const getRate = jest.fn().mockResolvedValue(41);
  const sync = { syncContribution: jest.fn(), removeContribution: jest.fn() };
  const service = new TransactionsService(
    prisma as never,
    {
      resolveAssignedMemberId: jest.fn().mockResolvedValue({
        workspaceId: 'ws-1',
        assignedMemberId: null,
      }),
      resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('ws-1'),
    } as never,
    { getRate } as never,
    { ensureSystemCategories: jest.fn() } as never,
    undefined,
    { validate: jest.fn().mockResolvedValue(policyCategory) } as never,
    sync,
  );
  return { prisma, service, getRate, sync };
}

type Call = [{ data: Record<string, unknown> }];
const updateData = (prisma: ReturnType<typeof makeService>['prisma']) =>
  (prisma.transaction.update.mock.calls as Call[])[0][0].data;

describe('transaction exchange rate', () => {
  it('rejects moving USD to PLN even with a primary-currency rate', async () => {
    const { service, prisma } = makeService();
    prisma.account.findFirst.mockResolvedValue({ id: 'pln', currency: 'PLN' });
    await expect(
      service.update('u', 'tx-1', {
        accountId: 'pln',
        exchangeRateToPrimary: 10,
      }),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.transaction.update).not.toHaveBeenCalled();
  });

  it('moves USD between USD accounts without revaluing it', async () => {
    const { service, prisma } = makeService();
    prisma.account.findFirst.mockResolvedValue({ id: 'usd', currency: 'USD' });
    await service.update('u', 'tx-1', { accountId: 'usd' });
    expect(updateData(prisma)).toMatchObject({
      accountId: 'usd',
      currency: 'USD',
      exchangeRateToPrimary: 40,
      amountInPrimaryCurrency: 4000,
    });
  });

  it('keeps the stored rate and equivalent when only the description changes', async () => {
    const { prisma, service, getRate, sync } = makeService();
    await service.update('u', 'tx-1', { description: 'new' });
    const data = updateData(prisma);
    expect(getRate).not.toHaveBeenCalled();
    expect(data.exchangeRateToPrimary).toBe(40);
    expect(data.amountInPrimaryCurrency).toBe(4000);
    expect(sync.syncContribution).not.toHaveBeenCalled();
  });

  it('recomputes the pair from the stored rate when only the amount changes', async () => {
    const { prisma, service } = makeService();
    await service.update('u', 'tx-1', { amount: 200 });
    const data = updateData(prisma);
    expect(data.exchangeRateToPrimary).toBe(40);
    expect(data.amountInPrimaryCurrency).toBe(8000);
  });

  it('writes an explicit rate together with its equivalent', async () => {
    const { prisma, service } = makeService();
    await service.update('u', 'tx-1', {
      amount: 100,
      exchangeRateToPrimary: 42,
    });
    const data = updateData(prisma);
    expect(data.exchangeRateToPrimary).toBe(42);
    expect(data.amountInPrimaryCurrency).toBe(4200);
  });

  it('revalues at the current rate when the date changes', async () => {
    const { prisma, service } = makeService();
    await service.update('u', 'tx-1', { date: '2026-12-02T00:00:00.000Z' });
    const data = updateData(prisma);
    expect(data.exchangeRateToPrimary).toBe(41);
    expect(data.amountInPrimaryCurrency).toBe(4100);
  });

  it('rejects a rate other than 1 for an account in the primary currency', async () => {
    const { service } = makeService('UAH', 'UAH');
    await expect(
      service.create('u', {
        accountId: 'account-1',
        type: 'income',
        amount: 10,
        categoryId: 'cat-1',
        date: '2026-12-01',
        exchangeRateToPrimary: 2,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.update('u', 'tx-1', { exchangeRateToPrimary: 2 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('uses 1 when the omitted rate meets a primary-currency account', async () => {
    const { prisma, service } = makeService('UAH', 'UAH');
    await service.create('u', {
      accountId: 'account-1',
      type: 'income',
      amount: 10,
      categoryId: 'cat-1',
      date: '2026-12-01',
    });
    const data = (prisma.transaction.create.mock.calls as Call[])[0][0].data;
    expect(data.exchangeRateToPrimary).toBe(1);
    expect(data.amountInPrimaryCurrency).toBe(10);
  });
});

describe('linked investment contribution', () => {
  it('copies the preserved rate and equivalent to the contribution', async () => {
    const { prisma, service } = makeService('USD', 'UAH', {
      ...category,
      key: 'investment',
    });
    const investment = { upsert: jest.fn() };
    Object.assign(prisma, { investment });
    const row = {
      id: 'tx-1',
      workspaceId: 'ws-1',
      accountId: 'account-1',
      memberId: 'member-1',
      amount: 100,
      currency: 'USD',
      exchangeRateToPrimary: 40,
      amountInPrimaryCurrency: 4000,
      date,
      description: 'new',
    };
    prisma.transaction.update.mockImplementation(
      (input: { data: Record<string, unknown> }) =>
        Promise.resolve({ ...row, ...input.data }),
    );
    Object.assign(service, {
      transactionInvestmentSync: new TransactionInvestmentSyncService(),
    });
    prisma.transaction.findFirst.mockResolvedValue({
      ...(await prisma.transaction.findFirst()),
      memberId: 'member-1',
    });
    await service.update('u', 'tx-1', { description: 'new' });
    const call = investment.upsert.mock.calls[0] as [
      { update: Record<string, unknown> },
    ];
    expect(call[0].update.exchangeRateToPrimary).toBe(40);
    expect(call[0].update.amountInPrimaryCurrency).toBe(4000);
  });
});

describe('transaction DTO exchange rate', () => {
  const errors = (cls: new () => object, rate: unknown) =>
    validateSync(
      plainToInstance(cls, {
        accountId: 'a',
        type: 'income',
        amount: 1,
        categoryId: 'c',
        date: '2026-12-01',
        exchangeRateToPrimary: rate,
      }),
    ).filter((e) => e.property === 'exchangeRateToPrimary');

  it.each([CreateTransactionDto, UpdateTransactionDto])(
    'requires a strictly positive rate (%p)',
    (cls) => {
      expect(errors(cls, 0)).not.toEqual([]);
      expect(errors(cls, -1)).not.toEqual([]);
      expect(errors(cls, 1)).toEqual([]);
      expect(errors(cls, 0.025)).toEqual([]);
      expect(errors(cls, null)).not.toEqual([]);
      expect(errors(cls, undefined)).toEqual([]);
    },
  );
});
