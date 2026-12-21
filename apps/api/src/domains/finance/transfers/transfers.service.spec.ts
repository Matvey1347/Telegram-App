import { Prisma } from '@prisma/client';
import { ConflictException } from '@nestjs/common';
import { TransfersService } from './transfers.service';

it('values both transfer legs on the transfer date and preserves missing-rate values', async () => {
  const date = new Date('2026-07-26T08:00:00Z');
  const findMany = jest.fn();
  const row = {
    id: 'transfer',
    date,
    fromAmount: new Prisma.Decimal(20),
    fromCurrency: 'PLN',
    toAmount: new Prisma.Decimal(9),
    toCurrency: 'USD',
  };
  const prepareHistoricalRateSources = jest
    .fn()
    .mockResolvedValue(
      new Map([
        [
          date.toISOString(),
          { getRate: (from: string) => (from === 'PLN' ? 10 : null) },
        ],
      ]),
    );
  const service = new TransfersService(
    {
      transfer: { findMany, count: jest.fn(), groupBy: async () => [] },
      $transaction: async () => [[row], 1],
    } as never,
    {} as never,
    {
      require: async () => ({ workspaceId: 'workspace' }),
      can: async () => false,
    } as never,
    { prepareHistoricalRateSources } as never,
  );

  const page = await service.findAll('user', { displayCurrency: 'UAH' });

  expect(page.items[0]).toMatchObject({
    fromCurrency: 'PLN',
    toCurrency: 'USD',
    fromAmount: row.fromAmount,
    toAmount: row.toAmount,
    displayWithdrawal: { amount: '-200', currency: 'UAH' },
    displayReceipt: { amount: '9', currency: 'USD', rateUnavailable: true },
  });
  expect(findMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: { workspaceId: 'workspace', deletedAt: null },
    }),
  );
  expect(prepareHistoricalRateSources).toHaveBeenCalledTimes(1);
  expect(prepareHistoricalRateSources).toHaveBeenCalledWith('workspace', [
    date,
    date,
  ]);
});

describe('TransfersService update conflicts and calendar dates', () => {
  const existing = {
    id: 't1',
    workspaceId: 'w',
    fromAccountId: 'a1',
    toAccountId: 'a2',
    fromAmount: new Prisma.Decimal(10),
    toAmount: new Prisma.Decimal(10),
    date: new Date(),
  };
  const build = (
    updateMany: jest.Mock,
    findAccount = jest.fn(async ({ where }) => ({
      id: where.id,
      currency: 'EUR',
    })),
  ) => {
    const prisma: Record<string, unknown> = {
      transfer: {
        findFirst: async () => existing,
        updateMany,
        groupBy: async () => [],
        findUniqueOrThrow: async () => existing,
      },
      account: { findFirst: findAccount },
      $queryRaw: async (_s: unknown, id: string) => [{ currency: 'EUR', id }],
    };
    prisma.$transaction = async (fn: (tx: unknown) => unknown) => fn(prisma);
    return new TransfersService(
      prisma as never,
      { resolveWorkspaceIdForUser: async () => 'w' } as never,
      { requireOwnOrAny: async () => undefined } as never,
      {} as never,
    );
  };

  it('does not recalculate money for a text-only edit and guards the write by snapshot', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const findAccount = jest.fn();
    await build(updateMany, findAccount).update('u', 't1', {
      description: 'x',
    } as never);
    expect(findAccount).not.toHaveBeenCalled();
    const arg = updateMany.mock.calls[0][0];
    expect(arg.data).not.toHaveProperty('toCurrency');
    expect(arg.where).toMatchObject({
      deletedAt: null,
      fromAccountId: 'a1',
      toAccountId: 'a2',
    });
  });

  it('writes the account and its currency together, guarded by the read snapshot', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    await build(updateMany).update('u', 't1', { toAccountId: 'a3' } as never);
    const arg = updateMany.mock.calls[0][0];
    expect(arg.data).toMatchObject({ toAccountId: 'a3', toCurrency: 'EUR' });
    expect(arg.where.toAccountId).toBe('a2');
  });

  it('answers 409 when a concurrent PATCH or delete changed the row after the read', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 0 });
    await expect(
      build(updateMany).update('u', 't1', { toAccountId: 'a3' } as never),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('selects a transfer at 00:30 Warsaw on its own calendar day in a UTC process', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const service = new TransfersService(
      {
        workspace: { findUnique: async () => ({ timezone: 'Europe/Warsaw' }) },
        transfer: { findMany, count: jest.fn(), groupBy: async () => [] },
        $transaction: async () => [[], 0],
      } as never,
      {} as never,
      {
        require: async () => ({ workspaceId: 'w' }),
        can: async () => false,
      } as never,
      {} as never,
    );
    await service.findAll('u', {
      dateFrom: '2026-12-20',
      dateTo: '2026-12-20',
    } as never);
    expect(findMany.mock.calls[0][0].where.date).toEqual({
      gte: new Date('2026-12-19T23:00:00Z'),
      lt: new Date('2026-12-20T23:00:00Z'),
    });
  });
});
