import { decimal } from './domain/decimal';
import { valueAdSalesChannelMoney } from './telegram-ad-sales-channel-display-money';

it('values channel sale metrics at their source dates and keeps missing currencies separate', async () => {
  const soldAt = new Date('2026-08-01T10:00:00Z');
  const paidAt = new Date('2026-08-02T10:00:00Z');
  const calculatedAt = new Date('2026-08-03T10:00:00Z');
  const sale = {
    id: 'sale',
    advertiserName: 'Advertiser',
    status: 'CONFIRMED' as const,
    createdAt: soldAt,
    settlementCurrency: 'USD',
    dealKind: 'PLACEMENT' as const,
    leadCount: null,
    payments: [],
  };
  const payment = {
    amount: decimal(40),
    amountInPrimaryCurrency: decimal(1_680),
    paidAt,
    payment: { status: 'ACTIVE' as const },
  };
  const placement = {
    id: 'usd',
    sale,
    currency: 'USD',
    status: 'COMPLETED' as const,
    agreedPrice: decimal(100),
    recommendedPrice: decimal(120),
    scheduledAt: paidAt,
    publishedAt: paidAt,
    paymentAllocations: [payment],
    recognizedAllocations: [payment],
  };
  const prepareHistoricalRateSources = jest.fn().mockResolvedValue(
    new Map([
      [
        soldAt.toISOString(),
        { getRate: (from: string) => (from === 'USD' ? 40 : null) },
      ],
      [paidAt.toISOString(), { getRate: () => 42 }],
      [calculatedAt.toISOString(), { getRate: () => 10 }],
    ]),
  );

  const result = await valueAdSalesChannelMoney(
    { prepareHistoricalRateSources } as never,
    'workspace',
    'UAH',
    {
      performance: { actualViewsFinal: 1_000 },
      recentSales: [{ placementId: 'usd' }, { placementId: 'eur' }],
    },
    [
      placement,
      {
        ...placement,
        id: 'eur',
        currency: 'EUR',
        agreedPrice: decimal(10),
        recommendedPrice: decimal(10),
        recognizedAllocations: [],
        paymentAllocations: [],
      },
    ],
    { calculatedAt, currency: 'PLN', recommendedPrice: decimal(50) },
    { from: soldAt, to: calculatedAt },
  );

  const missing = { amount: '10', currency: 'EUR', rateUnavailable: true };
  expect(result.displayMoney).toEqual({
    recommendedPrice: { amount: '500', currency: 'UAH' },
    paidRevenue: [{ amount: '1680', currency: 'UAH' }],
    actualCpm: [missing, { amount: '4000', currency: 'UAH' }],
    underpricing: [{ amount: '800', currency: 'UAH' }],
    outstanding: [missing],
  });
  expect(result.recentSales).toEqual([
    {
      placementId: 'usd',
      displayAgreedPrice: { amount: '4000', currency: 'UAH' },
    },
    { placementId: 'eur', displayAgreedPrice: missing },
  ]);
  expect(prepareHistoricalRateSources).toHaveBeenCalledTimes(1);
});
