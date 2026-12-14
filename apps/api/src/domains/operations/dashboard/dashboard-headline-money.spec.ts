import { valueDashboardHeadline } from './dashboard-headline-money';

describe('dashboard headline money', () => {
  const summary = {
    primaryCurrency: 'UAH',
    secondaryCurrency: 'PLN',
    advertisingRevenueForPeriod: 2_060,
    revenuePerActiveSubscriber: 123,
    accountBalances: [
      { currency: 'USD', balance: 18, primary: 738, secondary: null },
      { currency: 'EUR', balance: 14, primary: null, secondary: null },
    ],
  };

  it('uses the requested currency and preserves a native balance when a rate is absent', async () => {
    const getRate = jest.fn((currency: string) =>
      Promise.resolve(currency === 'UAH' ? 0.025 : null),
    );
    const prepareRateSource = jest.fn().mockResolvedValue({ getRate });
    const result = await valueDashboardHeadline(summary, 'workspace', 'USD', {
      prepareRateSource,
    } as never);
    expect(prepareRateSource).toHaveBeenCalledTimes(1);
    expect(prepareRateSource).toHaveBeenCalledWith('workspace', undefined, {
      refreshMissing: false,
    });
    expect(result).toMatchObject({
      advertisingRevenue: { amount: '51.5', currency: 'USD' },
      revenuePerActiveSubscriber: { amount: '3.075', currency: 'USD' },
      accountBalance: [
        { amount: '14', currency: 'EUR', rateUnavailable: true },
        { amount: '18', currency: 'USD' },
      ],
    });
  });

  it('uses the prepared accounting balances in the primary currency without a second rate read', async () => {
    const prepareRateSource = jest.fn();
    const result = await valueDashboardHeadline(summary, 'workspace', 'UAH', {
      prepareRateSource,
    } as never);
    expect(prepareRateSource).not.toHaveBeenCalled();
    expect(result.advertisingRevenue).toEqual({
      amount: '2060',
      currency: 'UAH',
    });
    expect(result.accountBalance).toEqual([
      { amount: '14', currency: 'EUR', rateUnavailable: true },
      { amount: '738', currency: 'UAH' },
    ]);
  });

  it('values the finance rings on the headline rate and excludes withdrawals', async () => {
    const getRate = jest.fn().mockResolvedValue(0.025);
    const result = await valueDashboardHeadline(
      {
        ...summary,
        accountBalances: [],
        investmentBreakdownForPeriod: [
          {
            origin: 'EXTERNAL',
            movements: [
              { movementType: 'CONTRIBUTION', amountInPrimaryCurrency: 400 },
              { movementType: 'WITHDRAWAL', amountInPrimaryCurrency: -80 },
            ],
          },
        ],
        reinvestedEarningsForPeriod: 80,
        expensesBreakdownForPeriod: { channels: 200, other: 120 },
      },
      'workspace',
      'USD',
      { prepareRateSource: jest.fn().mockResolvedValue({ getRate }) } as never,
    );

    expect(result.financeMix).toEqual({
      investments: { amount: '10', currency: 'USD' },
      reinvestments: { amount: '2', currency: 'USD' },
      channelExpenses: { amount: '5', currency: 'USD' },
      otherExpenses: { amount: '3', currency: 'USD' },
    });
    expect(getRate).toHaveBeenCalledTimes(1);
  });
});
