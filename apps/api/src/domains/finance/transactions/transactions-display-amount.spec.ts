import { Prisma } from '@prisma/client';
import { TransactionsService } from './transactions.service';

describe('transaction list display amount', () => {
  it('uses the requested currency and preserves the original when no dated rate is available', async () => {
    const date = new Date('2026-09-10T10:00:00Z');
    const amount = new Prisma.Decimal(18);
    const items = ['USD', 'EUR'].map((currency) => ({
      id: currency,
      workspaceId: 'workspace',
      amount,
      currency,
      date,
    }));
    const findMany = jest.fn().mockResolvedValue(items);
    const prisma = {
      transaction: { findMany, count: jest.fn().mockResolvedValue(items.length) },
      $transaction: (queries: Promise<unknown>[]) => Promise.all(queries),
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    const prepareHistoricalRateSources = jest.fn().mockResolvedValue(
      new Map([
        [date.toISOString(), { getRate: (from: string) => from === 'USD' ? 41 : null }],
      ]),
    );
    const service = new TransactionsService(
      prisma as never,
      {} as never,
      { prepareHistoricalRateSources } as never,
      { ensureSystemCategories: jest.fn() } as never,
      {
        require: jest.fn().mockResolvedValue({ workspaceId: 'workspace', memberId: 'member' }),
        can: jest.fn().mockResolvedValue(false),
      } as never,
    );
    const result = await service.findAll('user', { displayCurrency: 'UAH' });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { workspaceId: 'workspace', deletedAt: null } }),
    );
    expect(prepareHistoricalRateSources).toHaveBeenCalledTimes(1);
    expect(result.items).toMatchObject([
      { amount, currency: 'USD', displayAmount: { amount: '738', currency: 'UAH' } },
      { amount, currency: 'EUR', displayAmount: { amount: '18', currency: 'EUR', rateUnavailable: true } },
    ]);

    const switched = await service.findAll('user', { displayCurrency: 'USD' });
    expect(switched.items[0].displayAmount).toEqual({ amount: '18', currency: 'USD' });
    expect(prepareHistoricalRateSources).toHaveBeenLastCalledWith('workspace', [date]);
  });
});
