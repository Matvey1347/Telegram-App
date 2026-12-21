import { BadRequestException } from '@nestjs/common';
import { TransactionsService } from './transactions.service';

describe('transaction exchange rates', () => {
  it('preserves the original rate and equivalent when editing a description, including the investment', async () => {
    const existing = {
      id: 'transaction-1',
      workspaceId: 'workspace-1',
      accountId: 'account-1',
      type: 'income',
      amount: 100,
      currency: 'USD',
      exchangeRateToPrimary: 40,
      amountInPrimaryCurrency: 4000,
      date: new Date('2026-12-20T12:00:00Z'),
      categoryId: 'investment',
      category: 'Investment',
      categoryRef: { key: 'investment' },
      memberId: 'member-1',
      investment: { origin: 'EXTERNAL' },
    };
    const upsert = jest.fn((input: { update: Record<string, unknown> }) => {
      void input;
    });
    const tx = {
      transaction: {
        update: jest.fn(({ data }: { data: Record<string, unknown> }) => ({
          ...existing,
          ...data,
        })),
      },
      investment: { upsert },
      $executeRaw: jest.fn(),
    };
    const prisma = {
      transaction: { findFirst: jest.fn().mockResolvedValue(existing) },
      account: { findFirst: jest.fn().mockResolvedValue({ currency: 'USD' }) },
      workspace: {
        findUnique: jest.fn().mockResolvedValue({ primaryCurrency: 'UAH' }),
      },
      $queryRaw: jest.fn().mockResolvedValue([]),
      $transaction: (callback: (client: typeof tx) => unknown) => callback(tx),
    };
    const service = new TransactionsService(
      prisma as never,
      {
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
      } as never,
      { getRate: jest.fn().mockResolvedValue(41) } as never,
      { ensureSystemCategories: jest.fn() } as never,
      { requireOwnOrAny: jest.fn() } as never,
      {
        validate: jest.fn().mockResolvedValue({
          id: 'investment',
          key: 'investment',
          name: 'Investment',
          type: 'income',
        }),
      } as never,
    );
    await service.update('user-1', 'transaction-1', {
      description: 'Updated',
      date: '2026-12-20',
    });
    expect(tx.transaction.update.mock.calls[0][0].data).toMatchObject({
      exchangeRateToPrimary: 40,
      amountInPrimaryCurrency: 4000,
    });
    expect(upsert.mock.calls[0][0].update).toMatchObject({
      exchangeRateToPrimary: 40,
      amountInPrimaryCurrency: 4000,
    });
    await service.update('user-1', 'transaction-1', {
      amount: 120,
      exchangeRateToPrimary: 41,
    });
    expect(tx.transaction.update.mock.calls[1][0].data).toMatchObject({
      exchangeRateToPrimary: 41,
      amountInPrimaryCurrency: 4920,
    });
    expect(upsert.mock.calls[1][0].update).toMatchObject({
      exchangeRateToPrimary: 41,
      amountInPrimaryCurrency: 4920,
    });
    await service.update('user-1', 'transaction-1', { date: '2026-12-21' });
    expect(tx.transaction.update.mock.calls[2][0].data).toMatchObject({
      exchangeRateToPrimary: 41,
      amountInPrimaryCurrency: 4100,
    });
    prisma.account.findFirst.mockResolvedValue({ currency: 'UAH' });
    await expect(
      service.update('user-1', 'transaction-1', { exchangeRateToPrimary: 2 }),
    ).rejects.toThrow(BadRequestException);
    expect(tx.transaction.update).toHaveBeenCalledTimes(3);
  });

  it('rejects a non-unit rate for a new transaction in the primary currency', async () => {
    const create = jest.fn();
    const service = new TransactionsService(
      {
        account: {
          findFirst: jest.fn().mockResolvedValue({ currency: 'UAH' }),
        },
        workspace: {
          findUnique: jest.fn().mockResolvedValue({ primaryCurrency: 'UAH' }),
        },
        transaction: { create },
      } as never,
      {
        resolveAssignedMemberId: jest
          .fn()
          .mockResolvedValue({ workspaceId: 'workspace-1' }),
      } as never,
      {} as never,
      { ensureSystemCategories: jest.fn() } as never,
      { require: jest.fn() } as never,
      {
        validate: jest.fn().mockResolvedValue({
          id: 'category',
          name: 'Income',
          type: 'income',
        }),
      } as never,
    );
    await expect(
      service.create('user-1', {
        accountId: 'account-1',
        type: 'income',
        amount: 100,
        exchangeRateToPrimary: 2,
        categoryId: 'category',
        date: '2026-12-20',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(create).not.toHaveBeenCalled();
  });
});
