import { Prisma } from '@prisma/client';
import { TransfersService } from './transfers.service';

it('filters by workspace day and values both legs on the transfer date, preserving missing rates', async () => {
  const date = new Date('2026-07-26T08:00:00Z');
  const findMany = jest.fn();
  const row = {
    id: 'transfer', date, fromAmount: new Prisma.Decimal(20), fromCurrency: 'PLN',
    toAmount: new Prisma.Decimal(9), toCurrency: 'USD',
  };
  const prepareHistoricalRateSources = jest.fn().mockResolvedValue(new Map([
    [date.toISOString(), { getRate: (from: string) => from === 'PLN' ? 10 : null }],
  ]));
  const service = new TransfersService(
    {
      workspace: {
        findUnique: () => Promise.resolve({ timezone: 'Europe/Warsaw' }),
      },
      transfer: { findMany, count: jest.fn(), groupBy: async () => [] },
      $transaction: async () => [[row], 1],
    } as never,
    {} as never,
    { require: async () => ({ workspaceId: 'workspace' }), can: async () => false } as never,
    { prepareHistoricalRateSources } as never,
  );

  const page = await service.findAll('user', {
    displayCurrency: 'UAH',
    dateFrom: '2026-07-26',
    dateTo: '2026-07-26',
  });

  expect(page.items[0]).toMatchObject({
    fromCurrency: 'PLN', toCurrency: 'USD', fromAmount: row.fromAmount, toAmount: row.toAmount,
    displayWithdrawal: { amount: '-200', currency: 'UAH' },
    displayReceipt: { amount: '9', currency: 'USD', rateUnavailable: true },
  });
  expect(findMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: {
        workspaceId: 'workspace',
        deletedAt: null,
        date: {
          gte: new Date('2026-07-25T22:00:00Z'),
          lt: new Date('2026-07-26T22:00:00Z'),
        },
      },
    }),
  );
  expect(prepareHistoricalRateSources).toHaveBeenCalledTimes(1);
  expect(prepareHistoricalRateSources).toHaveBeenCalledWith('workspace', [date, date]);
});
