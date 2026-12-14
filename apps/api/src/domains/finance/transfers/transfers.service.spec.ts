import { Prisma } from '@prisma/client';
import { TransfersService } from './transfers.service';

it('values both transfer legs on the transfer date and preserves missing-rate values', async () => {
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
      transfer: { findMany, count: jest.fn(), groupBy: async () => [] },
      $transaction: async () => [[row], 1],
    } as never,
    {} as never,
    { require: async () => ({ workspaceId: 'workspace' }), can: async () => false } as never,
    { prepareHistoricalRateSources } as never,
  );

  const page = await service.findAll('user', { displayCurrency: 'UAH' });

  expect(page.items[0]).toMatchObject({
    fromCurrency: 'PLN', toCurrency: 'USD', fromAmount: row.fromAmount, toAmount: row.toAmount,
    displayWithdrawal: { amount: '-200', currency: 'UAH' },
    displayReceipt: { amount: '9', currency: 'USD', rateUnavailable: true },
  });
  expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { workspaceId: 'workspace', deletedAt: null } }));
  expect(prepareHistoricalRateSources).toHaveBeenCalledTimes(1);
  expect(prepareHistoricalRateSources).toHaveBeenCalledWith('workspace', [date, date]);
});
