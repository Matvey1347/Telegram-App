import 'reflect-metadata';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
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
    updatedAt: date,
    deletedAt: null,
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
    transactionCategory: {
      findFirst: jest.fn().mockResolvedValue(policyCategory),
    },
    workspaceMember: {
      findFirst: jest.fn().mockResolvedValue({ id: 'member-1' }),
    },
    transaction: {
      findFirst: jest.fn().mockResolvedValue(existing),
      create: jest.fn().mockResolvedValue({ id: 'tx-1' }),
      update: jest.fn().mockResolvedValue({ id: 'tx-1' }),
    },
    $executeRaw: jest.fn(),
    $executeRawUnsafe: jest.fn().mockResolvedValue(0),
    $queryRaw: jest.fn(async () => [
      { currency: (await prisma.account.findFirst()).currency },
    ]),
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
    undefined,
    sync,
  );
  return { prisma, service, getRate, sync, existing };
}

type Call = [{ data: Record<string, unknown> }];
const updateData = (prisma: ReturnType<typeof makeService>['prisma']) =>
  (prisma.transaction.update.mock.calls as Call[])[0][0].data;

describe('ordinary transaction PATCH', () => {
  const missingRow = () =>
    new Prisma.PrismaClientKnownRequestError('Record not found', {
      code: 'P2025',
      clientVersion: Prisma.prismaVersion.client,
    });
  it.each(['', null, undefined])(
    'applies memberId %p to an existing link',
    async (value) => {
      const { prisma, service, existing } = makeService();
      prisma.transaction.findFirst.mockResolvedValue({
        ...existing,
        memberId: 'member-1',
      });
      const dto = plainToInstance(
        UpdateTransactionDto,
        value === undefined ? { description: 'new' } : { memberId: value },
      );
      await service.update('u', 'tx-1', dto);
      expect(updateData(prisma).memberId).toBe(
        value === undefined ? 'member-1' : null,
      );
    },
  );

  it('cannot clear the investor', async () => {
    const { prisma, service, existing } = makeService('USD', 'USD', {
      ...category,
      key: 'investment',
    });
    prisma.transaction.findFirst.mockResolvedValue({
      ...existing,
      memberId: 'member-1',
    });
    await expect(
      service.update('u', 'tx-1', { memberId: null }),
    ).rejects.toThrow('memberId is required for Investment');
    expect(prisma.transaction.update).not.toHaveBeenCalled();
  });

  it('rejects a stale client version before writing', async () => {
    const { prisma, service } = makeService();
    await expect(
      service.update('u', 'tx-1', {
        expectedUpdatedAt: new Date(0).toISOString(),
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.transaction.update).not.toHaveBeenCalled();
  });

  it('rejects a description based on the snapshot before a concurrent amount change', async () => {
    const { prisma, service, existing } = makeService('USD', 'USD');
    let row = {
      ...existing,
      exchangeRateToPrimary: 1,
      amountInPrimaryCurrency: 100,
    };
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    prisma.transaction.findFirst.mockImplementation(async () => {
      const snapshot = { ...row };
      if (prisma.transaction.findFirst.mock.calls.length === 2) release();
      await barrier;
      return snapshot;
    });
    prisma.transaction.update.mockImplementation(
      ({
        where,
        data,
      }: {
        where: Partial<typeof row>;
        data: Partial<typeof row>;
      }) => {
        if (where.updatedAt && where.updatedAt !== row.updatedAt) {
          return Promise.reject(missingRow());
        }
        row = { ...row, ...data, updatedAt: new Date(date.getTime() + 1) };
        return Promise.resolve(row);
      },
    );
    const [amount, note] = await Promise.allSettled([
      service.update('u', 'tx-1', { amount: 150 }),
      service.update('u', 'tx-1', { description: 'new' }),
    ]);
    expect(amount.status).toBe('fulfilled');
    expect(note.status).toBe('rejected');
    if (note.status === 'rejected')
      expect(note.reason).toBeInstanceOf(ConflictException);
    expect(row.amount).toBe(150);
    expect(String(row.amountInPrimaryCurrency)).toBe('150');
  });

  it('conflicts if the row is deleted after reading', async () => {
    const { service, prisma } = makeService();
    prisma.transaction.update.mockRejectedValueOnce(missingRow());
    await expect(service.update('u', 'tx-1', {})).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(prisma.transaction.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'tx-1',
          workspaceId: 'ws-1',
          deletedAt: null,
          updatedAt: date,
        },
      }),
    );
  });
});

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
      amountInPrimaryCurrency: expect.anything(),
    });
    expect(String(updateData(prisma).amountInPrimaryCurrency)).toBe('4000');
  });

  it('keeps the stored rate and equivalent when only the description changes', async () => {
    const { prisma, service, getRate, sync } = makeService();
    await service.update('u', 'tx-1', { description: 'new' });
    const data = updateData(prisma);
    expect(getRate).not.toHaveBeenCalled();
    expect(data.exchangeRateToPrimary).toBe(40);
    expect(String(data.amountInPrimaryCurrency)).toBe('4000');
    expect(sync.syncContribution).not.toHaveBeenCalled();
  });

  it('recomputes the pair from the stored rate when only the amount changes', async () => {
    const { prisma, service } = makeService();
    await service.update('u', 'tx-1', { amount: 200 });
    const data = updateData(prisma);
    expect(data.exchangeRateToPrimary).toBe(40);
    expect(String(data.amountInPrimaryCurrency)).toBe('8000');
  });

  it('writes an explicit rate together with its equivalent', async () => {
    const { prisma, service } = makeService();
    await service.update('u', 'tx-1', {
      amount: 100,
      exchangeRateToPrimary: 42,
    });
    const data = updateData(prisma);
    expect(data.exchangeRateToPrimary).toBe(42);
    expect(String(data.amountInPrimaryCurrency)).toBe('4200');
  });

  it('revalues at the current rate when the date changes', async () => {
    const { prisma, service } = makeService();
    await service.update('u', 'tx-1', { date: '2026-12-02T00:00:00.000Z' });
    const data = updateData(prisma);
    expect(data.exchangeRateToPrimary).toBe(41);
    expect(String(data.amountInPrimaryCurrency)).toBe('4100');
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
    expect(String(data.amountInPrimaryCurrency)).toBe('10');
  });
});

describe('equivalent in the primary currency is exact', () => {
  it('stores 0.1 at rate 0.2 as 0.02 on create', async () => {
    const { prisma, service } = makeService();
    await service.create('u', {
      accountId: 'account-1',
      type: 'income',
      amount: 0.1,
      categoryId: 'cat-1',
      date: '2026-12-01',
      exchangeRateToPrimary: 0.2,
    });
    const data = (prisma.transaction.create.mock.calls as Call[])[0][0].data;
    expect(String(data.amountInPrimaryCurrency)).toBe('0.02');
  });

  it('stores 0.1 at rate 0.2 as 0.02 on update', async () => {
    const { prisma, service } = makeService();
    await service.update('u', 'tx-1', {
      amount: 0.1,
      exchangeRateToPrimary: 0.2,
    });
    expect(String(updateData(prisma).amountInPrimaryCurrency)).toBe('0.02');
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
