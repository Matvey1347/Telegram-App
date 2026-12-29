import { DashboardService } from './dashboard.service';
import { dashboardIsoDay } from './dashboard-period';

describe('DashboardService', () => {
  it.each([0.9, null])('values dashboard campaign spend at the placement date (rate %s)', async (rate) => {
    const from = new Date('2026-01-01T00:00:00Z');
    const to = new Date('2026-01-02T23:59:59.999Z');
    const channel = {
      id: 'channel-1',
      title: 'Channel',
      username: 'channel',
      photoUrl: null,
      currentSubscribersCount: 80,
      isActive: true,
      purchaseTransaction: { amountInPrimaryCurrency: 500 },
      adminLinks: [{ id: 'admin-1' }],
      audienceSnapshots: [
        {
          subscribersCount: 100,
          activeSubscribersEstimate: 60,
          viewRate: 0.5,
          dataQuality: 'good',
          hasExternalTrafficAnomaly: false,
        },
      ],
    };
    const campaign = {
      id: 'campaign-1',
      status: 'completed',
      placementDate: new Date('2026-01-02T12:00:00Z'),
      startedAt: null,
      createdAt: new Date('2025-12-01T12:00:00Z'),
      telegramInviteLinkId: 'link-1',
      inviteLinks: [{ joinedCount: 3, requestedCount: 2 }],
      joinedCount: 2,
      price: 200,
      priceInPrimaryCurrency: 200,
      currency: 'EUR',
      telegramChannel: {
        id: 'channel-1',
        title: 'Channel',
        username: 'channel',
        photoUrl: null,
        kpiCurrency: 'EUR',
        targetCpaFrom: null,
        targetCpa: 40,
        acceptableCpaFrom: null,
        acceptableCpa: 60,
        stopCpaFrom: null,
        stopCpa: 80,
      },
      promo: null,
    };
    const reads = {
      load: jest.fn().mockResolvedValue({
        workspace: { primaryCurrency: 'USD', secondaryCurrency: 'UAH' },
        periodTransactions: [
          {
            date: new Date('2026-01-01T12:00:00Z'),
            type: 'income',
            amountInPrimaryCurrency: 300,
            telegramChannelId: 'channel-1',
            category: 'Channel advertising revenue',
            categoryId: 'revenue-category',
            categoryRef: {
              key: 'channel_advertising_revenue',
              name: 'Channel advertising revenue',
              iconId: null,
              icon: null,
            },
          },
          {
            date: new Date('2026-01-01T14:00:00Z'),
            type: 'income',
            amountInPrimaryCurrency: 60,
            telegramChannelId: null,
            category: 'Telegram affiliate revenue',
            categoryId: 'affiliate-category',
            categoryRef: {
              key: 'telegram_affiliate_revenue',
              name: 'Telegram affiliate revenue',
              iconId: null,
              icon: null,
            },
          },
          {
            date: new Date('2026-01-01T15:00:00Z'),
            type: 'income',
            amountInPrimaryCurrency: 1_000,
            telegramChannelId: null,
            category: 'Investment',
            categoryId: 'investment-category',
            categoryRef: {
              key: 'investment',
              name: 'Investment',
              iconId: null,
              icon: null,
            },
          },
          {
            date: new Date('2026-01-01T16:00:00Z'),
            type: 'income',
            amountInPrimaryCurrency: 5_773,
            telegramChannelId: null,
            category: 'Fixing Balance',
            categoryId: null,
            categoryRef: null,
          },
          {
            date: new Date('2026-01-02T12:00:00Z'),
            type: 'expense',
            amountInPrimaryCurrency: 100,
            telegramChannelId: null,
            category: 'Operations',
            categoryId: 'expense-category',
            categoryRef: {
              key: 'operations',
              name: 'Operations',
              iconId: null,
              icon: null,
            },
          },
          {
            date: new Date('2026-01-02T13:00:00Z'),
            type: 'expense',
            amountInPrimaryCurrency: 400,
            telegramChannelId: null,
            category: 'Buy channels (legacy)',
            categoryRef: null,
          },
          {
            date: new Date('2026-01-02T14:00:00Z'),
            type: 'expense',
            amountInPrimaryCurrency: 25,
            telegramChannelId: 'channel-1',
            category: 'Advertising',
            categoryRef: { key: 'advertising', name: 'Advertising' },
          },
        ],
        periodCampaigns: [campaign],
        channels: [channel],
        members: 3,
        periodInvestments: [
          {
            id: 'investment-1',
            date: new Date('2026-01-01T13:00:00Z'),
            amount: 50,
            currency: 'USD',
            amountInPrimaryCurrency: 50,
            origin: 'EXTERNAL',
            movementType: 'CONTRIBUTION',
            notes: null,
            workspaceMember: {
              id: 'member-1',
              user: { name: 'Investor' },
            },
            account: { id: 'account-1', name: 'EUR account', currency: 'EUR' },
          },
        ],
        accountRows: [
          {
            account: {
              id: 'account-1',
              name: 'EUR account',
              currency: 'EUR',
              iconId: null,
              icon: null,
            },
            balance: 125,
          },
        ],
        campaignStatusCounts: { completed: 2, active: 1 },
        campaignsCount: 3,
        hypothesisStatusCounts: { testing: 2 },
        totalInvestedPrimary: 500,
        operatingProfitAllTime: 200,
        cumulativeBeforePeriod: 10,
        revenueByChannel: new Map([['channel-1', 400]]),
      }),
    };
    const convertCurrency = jest.fn(
      (amount: number, _from: string, toCurrency: string) =>
        Promise.resolve(toCurrency === 'USD' ? amount * 2 : amount * 40),
    );
    const conversion = {
      prepareRateSource: jest.fn().mockResolvedValue({ convertCurrency }),
      prepareHistoricalRateSources: jest.fn().mockResolvedValue(new Map([
        [campaign.placementDate.toISOString(), { getRate: jest.fn().mockResolvedValue(rate) }],
      ])),
    };
    const workspace = {
      resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
    };
    const service = new DashboardService(
      workspace as never,
      conversion as never,
      reads as never,
    );

    const result = await service.summary('user-1', {
      dateFrom: '2026-01-01',
      dateTo: '2026-01-02',
    });

    expect(result).not.toHaveProperty('categoryBreakdown');
    expect(workspace.resolveWorkspaceIdForUser).toHaveBeenCalledWith('user-1');
    expect(reads.load).toHaveBeenCalledWith('workspace-1', from, to);
    expect(conversion.prepareRateSource).toHaveBeenCalledTimes(1);
    expect(convertCurrency).toHaveBeenCalledTimes(2);
    expect(conversion.prepareHistoricalRateSources).toHaveBeenCalledWith(
      'workspace-1',
      [campaign.placementDate],
    );
    const spend = rate === null ? null : 180;
    expect(result).toEqual(
      expect.objectContaining({
        period: {
          dateFrom: dashboardIsoDay(from),
          dateTo: dashboardIsoDay(to),
        },
        totalBalancePrimary: 250,
        totalBalanceSecondary: 5000,
        incomeForPeriod: 360,
        excludedBalanceAdjustmentsForPeriod: 5_773,
        expensesForPeriod: 525,
        expensesBreakdownForPeriod: { channels: 425, other: 100 },
        profitForPeriod: -165,
        advertisingRevenueForPeriod: 300,
        investedCapital: 500,
        investedCapitalForPeriod: 50,
        operatingProfitAllTime: 200,
        remainingToBreakEven: 300,
        totalJoinedFromAds: 3,
        adSpendForPeriod: spend,
        adSpendForPeriodByCurrency: [
          rate === null
            ? { amount: '200', currency: 'EUR', rateUnavailable: true }
            : { amount: '180', currency: 'USD' },
        ],
        campaignsCount: 3,
        periodCampaignsCount: 1,
        campaignStatusCounts: { completed: 2, active: 1 },
        hypothesisStatusCounts: { testing: 2 },
      }),
    );
    expect(result.accountBalances[0]).toEqual(
      expect.objectContaining({ balance: 125, primary: 250, secondary: 5000 }),
    );
    expect(result.channelPerformance[0]).toEqual(
      expect.objectContaining({
        revenue: 300,
        allTimeRevenue: 400,
        spend,
        net: spend === null ? null : 120,
        remainingToBreakEven: 100,
      }),
    );
    expect(result.dailyTrend.reduce((sum, row) => sum + row.income, 0)).toBe(
      360,
    );
    expect(result.dailyTrend.at(-1)?.cumulativeProfitAfterInvestments).toBe(
      -1155,
    );
    expect(result.dailyTrend.at(-1)?.adSpend).toBe(spend);
    expect(result.bestCampaigns.map(({ cpa }) => cpa)).toEqual(
      spend === null ? [] : [spend / 5],
    );
  });

  it('revalues native amounts after a primary-currency change and counts investment transactions', async () => {
    const investmentDate = new Date('2026-09-09T12:00:00Z');
    const reads = {
      load: jest.fn().mockResolvedValue({
        workspace: { primaryCurrency: 'UAH', secondaryCurrency: 'USD' },
        periodTransactions: [
          {
            date: new Date('2026-09-08T12:00:00Z'),
            type: 'income',
            amount: 1_050,
            currency: 'UAH',
            amountInPrimaryCurrency: 23.6,
            telegramChannelId: null,
            category: 'Channel advertising revenue',
            categoryId: 'revenue-category',
            categoryRef: {
              key: 'channel_advertising_revenue',
              name: 'Channel advertising revenue',
            },
          },
          {
            date: new Date('2026-09-08T13:00:00Z'),
            type: 'expense',
            amount: 500,
            currency: 'UAH',
            amountInPrimaryCurrency: 11.2,
            telegramChannelId: null,
            category: 'Advertising',
            categoryId: 'advertising-category',
            categoryRef: { key: 'advertising', name: 'Advertising' },
          },
          {
            date: investmentDate,
            type: 'income',
            amount: 2_500,
            currency: 'PLN',
            amountInPrimaryCurrency: 57,
            telegramChannelId: null,
            category: 'Investment',
            categoryId: 'investment-category',
            categoryRef: { key: 'investment', name: 'Investment' },
          },
        ],
        periodCampaigns: [],
        channels: [
          {
            id: 'channel-1',
            title: 'Channel',
            username: null,
            photoUrl: null,
            currentSubscribersCount: 2_500,
            isActive: true,
            purchaseTransaction: null,
            adminLinks: [{ id: 'admin-1' }],
            audienceSnapshots: [
              {
                subscribersCount: 2_500,
                activeSubscribersEstimate: 2_100,
                viewRate: 0.5,
                dataQuality: 'good',
                hasExternalTrafficAnomaly: false,
              },
            ],
          },
        ],
        members: 1,
        periodInvestments: [
          {
            id: 'investment-1',
            date: investmentDate,
            amount: 2_500,
            currency: 'PLN',
            amountInPrimaryCurrency: 25_000,
            origin: 'EXTERNAL',
            movementType: 'CONTRIBUTION',
            notes: null,
            workspaceMember: {
              id: 'member-1',
              user: { name: 'Investor' },
            },
            account: null,
          },
        ],
        accountRows: [],
        campaignStatusCounts: {},
        campaignsCount: 0,
        hypothesisStatusCounts: {},
        totalInvestedPrimary: 0,
        operatingProfitAllTime: 0,
        cumulativeBeforePeriod: 0,
        revenueByChannel: new Map(),
      }),
    };
    const historicalSource = {
      convertCurrency: jest
        .fn()
        .mockImplementation((amount: number) => Promise.resolve(amount * 10)),
    };
    const conversion = {
      prepareHistoricalRateSources: jest
        .fn()
        .mockResolvedValue(
          new Map([[investmentDate.toISOString(), historicalSource]]),
        ),
      prepareRateSource: jest.fn(),
    };
    const service = new DashboardService(
      {
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
      } as never,
      conversion as never,
      reads as never,
    );

    const result = await service.summary('user-1', {
      dateFrom: '2026-09-01',
      dateTo: '2026-09-30',
    });

    expect(result).toEqual(
      expect.objectContaining({
        primaryCurrency: 'UAH',
        incomeForPeriod: 1_050,
        excludedBalanceAdjustmentsForPeriod: 0,
        expensesForPeriod: 500,
        expensesBreakdownForPeriod: { channels: 500, other: 0 },
        investedCapitalForPeriod: 25_000,
      }),
    );
    expect(conversion.prepareHistoricalRateSources).toHaveBeenCalledWith(
      'workspace-1',
      [investmentDate],
    );
    expect(conversion.prepareRateSource).not.toHaveBeenCalled();
  });

  it('returns no per-subscriber revenue when the active audience is empty', async () => {
    const reads = {
      load: jest.fn().mockResolvedValue({
        workspace: { primaryCurrency: 'USD', secondaryCurrency: 'EUR' },
        periodTransactions: [],
        periodCampaigns: [],
        channels: [],
        members: 0,
        periodInvestments: [],
        accountRows: [],
        campaignStatusCounts: {},
        campaignsCount: 0,
        hypothesisStatusCounts: {},
        totalInvestedPrimary: 0,
        operatingProfitAllTime: 0,
        cumulativeBeforePeriod: 0,
        revenueByChannel: new Map(),
      }),
    };
    const service = new DashboardService(
      {
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
      } as never,
      {} as never,
      reads as never,
    );

    const result = await service.summary('user-1', {
      dateFrom: '2026-01-01',
      dateTo: '2026-01-31',
    });

    expect(result).not.toHaveProperty('revenuePerActiveSubscriber');
  });

  it('ranks a campaign that has only waiting requests by its cost per attracted subscriber', async () => {
    const campaign = (id: string, price: number, counts: object) => ({
      id,
      status: 'active',
      placementDate: new Date('2026-01-02T12:00:00Z'),
      startedAt: null,
      createdAt: new Date('2026-01-01T12:00:00Z'),
      joinedCount: 0,
      price,
      currency: 'USD',
      telegramChannel: { id: 'channel-1', title: 'Closed', kpiCurrency: 'USD' },
      promo: null,
      ...counts,
    });
    const reads = {
      load: jest.fn().mockResolvedValue({
        workspace: { primaryCurrency: 'USD', secondaryCurrency: 'USD' },
        periodTransactions: [],
        periodCampaigns: [
          campaign('joined', 100, { inviteLinks: [{ joinedCount: 10, requestedCount: 0 }] }),
          campaign('requests-only', 100, { inviteLinks: [{ joinedCount: 0, requestedCount: 50 }] }),
          campaign('nobody', 100, { inviteLinks: [{ joinedCount: 0, requestedCount: 0 }] }),
          campaign('unknown', 100, {
            inviteLinks: [{ joinedCount: 5, requestedCount: 0 }],
            countsUnavailable: true,
          }),
        ],
        channels: [],
        members: 0,
        periodInvestments: [],
        accountRows: [],
        campaignStatusCounts: {},
        campaignsCount: 4,
        hypothesisStatusCounts: {},
        totalInvestedPrimary: 0,
        operatingProfitAllTime: 0,
        cumulativeBeforePeriod: 0,
        revenueByChannel: new Map(),
      }),
    };
    const service = new DashboardService(
      { resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1') } as never,
      { prepareHistoricalRateSources: jest.fn().mockResolvedValue(new Map()) } as never,
      reads as never,
    );

    const result = await service.summary('user-1', {
      dateFrom: '2026-01-01',
      dateTo: '2026-01-31',
    });

    const ranking = (rows: { id: string; cpa: number | null }[]) =>
      rows.map(({ id, cpa }) => [id, cpa]);
    expect(ranking(result.bestCampaigns)).toEqual([['requests-only', 2], ['joined', 10]]);
    expect(ranking(result.worstCampaigns)).toEqual([['joined', 10], ['requests-only', 2]]);
  });

  it('requires dashboard access before executing dashboard reads', async () => {
    const denied = new Error('denied');
    const authorization = { require: jest.fn().mockRejectedValue(denied) };
    const reads = { load: jest.fn() };
    const service = new DashboardService(
      {} as never,
      {} as never,
      reads as never,
      authorization as never,
    );

    await expect(service.summary('user-1')).rejects.toBe(denied);
    expect(authorization.require).toHaveBeenCalledWith(
      'user-1',
      'dashboard.view',
    );
    expect(reads.load).not.toHaveBeenCalled();
  });

  it('saves the request price in the authorized workspace and rejects read-only access', async () => {
    const price = { amount: 7, currency: 'UAH' };
    const authorization = {
      require: jest.fn().mockResolvedValue({
        workspaceId: 'authorized',
        isOwner: true,
        featureIds: [
          'dashboard',
          'finance',
          'channels',
          'advertising',
          'adSales.sales',
        ],
        permissionKeys: [],
      }),
    };
    const reads = { setRequestPrice: jest.fn().mockResolvedValue(price) };
    const service = new DashboardService(
      {} as never,
      {} as never,
      reads as never,
      authorization as never,
    );
    await expect(service.setRequestPrice('owner', price)).resolves.toEqual(
      price,
    );
    expect(reads.setRequestPrice).toHaveBeenCalledWith('authorized', price);
    authorization.require.mockRejectedValueOnce(new Error('Read only'));
    await expect(service.setRequestPrice('viewer', price)).rejects.toThrow(
      'Read only',
    );
    expect(reads.setRequestPrice).toHaveBeenCalledTimes(1);
  });
});
