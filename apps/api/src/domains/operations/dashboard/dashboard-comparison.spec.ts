import {
  comparisonRanges,
  comparisonInstantRange,
  completedComparisonEnd,
} from './dashboard-comparison-period';
import { DashboardComparisonService } from './dashboard-comparison.service';
jest.mock('./dashboard-postcard-evidence', () => ({
  readPostcardEvidence: jest.fn().mockResolvedValue({ selected: { from: '2026-12-01', to: '2026-12-07', channels: [] }, months: [] }),
}));
jest.mock('./dashboard-request-links', () => ({
  ...jest.requireActual<typeof import('./dashboard-request-links')>('./dashboard-request-links'),
  requestActivities: jest.fn(),
}));
import { requestActivities } from './dashboard-request-links';
import { resetBotRequestConversionCache } from './dashboard-bot-request-conversion';

describe('dashboard comparison', () => {
  it.each([0.025, null])('returns server-valued revenue or a flagged source amount (rate %s)', async (rate) => {
    const prisma = {
      workspace: { findUniqueOrThrow: jest.fn().mockResolvedValue({ primaryCurrency: 'UAH' }) },
      transaction: {
        findMany: jest.fn().mockResolvedValue([{
          id: 'existing-ad-revenue',
          workspaceId: 'workspace',
          date: new Date('2026-10-04T12:00:00Z'),
          type: 'income',
          amount: 800,
          currency: 'UAH',
          amountInPrimaryCurrency: 800,
          categoryRef: { key: 'channel_advertising_revenue' },
        }]),
      },
    };
    const prepareRateSource = jest.fn().mockResolvedValue({ getRate: jest.fn().mockResolvedValue(rate) });
    const service = new DashboardComparisonService(
      prisma as never,
      {
        require: jest.fn().mockResolvedValue({
          workspaceId: 'workspace',
          featureIds: ['dashboard', 'finance'],
          permissionKeys: ['dashboard.view', 'finance.view'],
          isOwner: false,
        }),
      } as never,
      { prepareRateSource } as never,
      {} as never,
      {} as never,
    );
    const result = await service.comparison('user', {
      dateFrom: '2026-10-01',
      dateTo: '2026-10-07',
      displayCurrency: 'USD',
    });
    expect(prepareRateSource).toHaveBeenCalledTimes(1);
    expect(result.periods[0].overall.earned).toBe(rate === null ? 800 : 20);
    if (rate === null) {
      expect(result).toMatchObject({ currency: 'UAH', rateUnavailable: true });
    } else {
      expect(result).toMatchObject({ currency: 'USD', accountingCurrency: 'UAH' });
    }
  });

  it('skips the sales breakdown when the dashboard does not request it', async () => {
    const prisma = {
      workspace: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ primaryCurrency: 'USD' }),
      },
      telegramAdSale: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new DashboardComparisonService(
      prisma as never,
      {
        require: jest.fn().mockResolvedValue({
          workspaceId: 'w',
          featureIds: ['adSales.sales'],
          permissionKeys: ['adSales.sales.view'],
        }),
      } as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const result = await service.comparison('user', {
      dateFrom: '2026-10-01',
      dateTo: '2026-10-07',
      includeSales: 'false',
    });
    expect(prisma.telegramAdSale.findMany).not.toHaveBeenCalled();
    expect(result.periods.every((period) => period.sales === null)).toBe(true);
    const legacy = await service.comparison('user', {
      dateFrom: '2026-10-01',
      dateTo: '2026-10-07',
    });
    expect(prisma.telegramAdSale.findMany).toHaveBeenCalledTimes(3);
    expect(legacy.periods[0].sales?.sold).toBe(0);
  });

  it('uses three disjoint periods of identical inclusive length across a month boundary', () => {
    const result = comparisonRanges(
      { dateFrom: '2026-12-01', dateTo: '2026-12-07' },
      new Date('2026-12-10'),
    );
    expect(
      result.map(({ from, to }) => [from.toISOString(), to.toISOString()]),
    ).toEqual([
      ['2026-12-01T00:00:00.000Z', '2026-12-07T23:59:59.999Z'],
      ['2026-11-24T00:00:00.000Z', '2026-11-30T23:59:59.999Z'],
      ['2026-11-17T00:00:00.000Z', '2026-11-23T23:59:59.999Z'],
    ]);
  });

  it('aligns a partial calendar month to the same elapsed time in previous months', () => {
    const now = new Date('2026-12-02T12:00:00Z');
    const ranges = comparisonRanges(
      { dateFrom: '2026-12-01', dateTo: '2026-12-31' },
      now,
    );
    expect(
      ranges.map(({ from, to }) => [from.toISOString(), to.toISOString()]),
    ).toEqual([
      ['2026-12-01T00:00:00.000Z', '2026-12-02T12:00:00.000Z'],
      ['2026-11-01T00:00:00.000Z', '2026-11-02T12:00:00.000Z'],
      ['2026-10-01T00:00:00.000Z', '2026-10-02T12:00:00.000Z'],
    ]);
    expect(completedComparisonEnd(ranges[1], now).toISOString()).toBe(
      '2026-11-01T23:59:59.999Z',
    );
  });

  it('does not leak channel, sales or transaction data when the dashboard role lacks those rights', async () => {
    const prisma = {
      workspace: {
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue({ primaryCurrency: 'UAH' }),
      },
      telegramChannel: { findMany: jest.fn() },
      transaction: { findMany: jest.fn() },
      telegramAdSale: { findMany: jest.fn() },
      adCampaign: { findMany: jest.fn() },
      $queryRaw: jest.fn(),
    };
    const service = new DashboardComparisonService(
      prisma as never,
      {
        require: jest.fn().mockResolvedValue({
          workspaceId: 'workspace',
          featureIds: ['dashboard'],
          permissionKeys: ['dashboard.view'],
          isOwner: false,
        }),
      } as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const result = await service.comparison('user', {
      dateFrom: '2026-12-01',
      dateTo: '2026-12-07',
    });
    expect(result.periods[0]).toMatchObject({
      channels: [],
      sales: null,
      overall: {
        earned: null,
        unsubscribed: null,
        reach24: null,
        breakEvenInvestment: null,
      },
    });
    expect(prisma.telegramChannel.findMany).not.toHaveBeenCalled();
    expect(prisma.transaction.findMany).not.toHaveBeenCalled();
    expect(prisma.telegramAdSale.findMany).not.toHaveBeenCalled();
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(result.periods[0].botRequestConversion).toBeNull();
    expect(prisma.adCampaign.findMany).not.toHaveBeenCalled();
  });

  it('computes bot request conversion per period only with the traffic right', async () => {
    const build = (permissionKeys: string[]) => {
      const prisma = {
        workspace: { findUniqueOrThrow: jest.fn().mockResolvedValue({ primaryCurrency: 'UAH' }) },
        telegramChannel: { findMany: jest.fn().mockResolvedValue([{ id: 'c1', title: 'C', photoUrl: null }]) },
        telegramInviteLinkSnapshot: {
          aggregate: jest.fn().mockResolvedValue({ _min: { syncedAt: new Date('2020-01-01T00:00:00Z') } }),
        },
        dashboardBotRequestDay: {
          findMany: jest.fn().mockResolvedValue([]),
          deleteMany: jest.fn().mockResolvedValue({}),
          createMany: jest.fn().mockResolvedValue({}),
        },
        $queryRaw: jest.fn().mockResolvedValue([]),
      };
      const activities = jest.mocked(requestActivities).mockReset().mockImplementation((_db, _w, _c, periods) => Promise.resolve(
        periods.map(() => [
          { kind: 'BOT', activity: { requests: 4 } },
          { kind: 'OTHER', activity: { requests: 6 } },
        ])));
      const service = new DashboardComparisonService(
        prisma as never,
        { require: jest.fn().mockResolvedValue({
          workspaceId: 'workspace', featureIds: ['dashboard', 'advertising', 'channels'],
          permissionKeys, isOwner: false,
        }) } as never,
        {} as never,
        { periodLinkActivity: jest.fn().mockResolvedValue([]) } as never,
        {} as never,
      );
      return { prisma, activities, run: () => service.comparison('user', { dateFrom: '2026-12-01', dateTo: '2026-12-07' }) };
    };
    resetBotRequestConversionCache();
    const allowed = build(['dashboard.view', 'advertising.view', 'channels.view']);
    const result = await allowed.run();
    // 7 days x 10 requests, 4 of them through the bot = 40%.
    expect(result.periods[0].botRequestConversion).toEqual({ total: 70, bot: 28, conversion: 0.4, since: null });
    expect(result.periods[1].botRequestConversion).toMatchObject({ conversion: 0.4 });
    const denied = build(['dashboard.view']);
    expect((await denied.run()).periods[0].botRequestConversion).toBeNull();
    expect(denied.activities).not.toHaveBeenCalled();
  });

  it('reports gross departures negatively, uses the weighted post average and refuses to invent missing age-point views', async () => {
    const prisma = {
      workspace: {
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue({ primaryCurrency: 'UAH' }),
      },
      telegramChannel: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'a', title: 'First', photoUrl: null, syncIncludeChannelStats: false },
          { id: 'b', title: 'Second', photoUrl: null },
          { id: 'c', title: 'No native graph', photoUrl: null },
        ]),
      },
      $queryRaw: jest.fn(async (query: { sql: string }) =>
        query.sql.includes('TelegramChannelStatsPoint')
          ? [
              { channelId: 'a', left: 21, joined: 150 },
              { channelId: 'b', left: 3, joined: 0 },
            ]
          : [
              { channelId: 'a', hours: 24, sum: 200, count: 1 },
              { channelId: 'b', hours: 24, sum: 900, count: 3 },
            ],
      ),
    };
    const service = new DashboardComparisonService(
      prisma as never,
      {
        require: jest.fn().mockResolvedValue({
          workspaceId: 'workspace',
          featureIds: ['dashboard', 'channels'],
          permissionKeys: ['channels.view'],
          isOwner: false,
        }),
      } as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const result = await service.comparison('user', {
      dateFrom: '2026-10-01',
      dateTo: '2026-10-07',
    });
    expect(result.periods[0].channels[0].metrics.unsubscribed).toBe(-21);
    expect(result.periods[0].channels[0].channelStatsSyncEnabled).toBe(false);
    expect(result.periods[0].channels[0]).toMatchObject({
      channelStatsHealth: { status: 'disabled' },
    });
    expect(result.periods[0].overall).toMatchObject({
      unsubscribed: -24,
      reach24: 275,
      reach48: null,
      reach72: null,
    });
    expect(result.periods[0].coverage?.unsubscribed).toEqual({
      measured: 2,
      total: 3,
    });
    expect(result.periods[0].channels[2].metrics.unsubscribed).toBeNull();
    expect(prisma.telegramChannel.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ workspaceId: 'workspace' }),
      }),
    );
  });
  it('uses local calendar dates for daily observations and actual instants for reach at midnight', async () => {
    const now = new Date('2026-07-03T22:40:34.120Z');
    jest.useFakeTimers().setSystemTime(now);
    try {
      const prisma = {
        workspace: {
          findUniqueOrThrow: jest.fn().mockResolvedValue({
            primaryCurrency: 'PLN',
            timezone: 'Europe/Warsaw',
          }),
        },
        telegramChannel: {
          findMany: jest
            .fn()
            .mockResolvedValue([{ id: 'a', title: 'Channel', photoUrl: null }]),
        },
        $queryRaw: jest
          .fn<Promise<unknown[]>, [{ sql: string; values: unknown[] }]>()
          .mockResolvedValue([]),
      };
      const service = new DashboardComparisonService(
        prisma as never,
        {
          require: jest.fn().mockResolvedValue({
            workspaceId: 'w',
            featureIds: ['dashboard', 'channels'],
            permissionKeys: ['channels.view'],
            isOwner: false,
          }),
        } as never,
        {} as never,
        {} as never,
        {} as never,
      );
      const result = await service.comparison('user', {
        dateFrom: '2026-07-01',
        dateTo: '2026-07-31',
      });
      expect(result.periods[0]).toMatchObject({
        from: '2026-07-01',
        to: '2026-07-04',
        completedThrough: '2026-07-03',
      });
      const queries = prisma.$queryRaw.mock.calls.map(([query]) => query);
      const native = queries.find((query) =>
        query.sql.includes('TelegramChannelStatsPoint'),
      );
      const reach = queries.find((query) =>
        query.sql.includes('TelegramPostMetricSnapshot'),
      );
      expect(native?.values).toContainEqual(
        new Date('2026-07-03T23:59:59.999Z'),
      );
      expect(reach?.values).toContainEqual(new Date('2026-06-30T22:00:00Z'));
      expect(reach?.values).toContainEqual(now);
      const repeat = new Date('2026-10-25T00:30:00Z');
      expect(
        comparisonInstantRange(
          {
            from: new Date('2026-10-25'),
            to: new Date('2026-10-25T02:30:00Z'),
          },
          'Europe/Warsaw',
          repeat,
        ).to,
      ).toEqual(repeat);
    } finally {
      jest.useRealTimers();
    }
  });

  it('uses the current instant as maturity cutoff even for elapsed historical cohorts', async () => {
    const now = new Date('2026-12-02T12:00:00Z');
    jest.useFakeTimers().setSystemTime(now);
    try {
      const prisma = {
        workspace: {
          findUniqueOrThrow: jest
            .fn()
            .mockResolvedValue({ primaryCurrency: 'UAH' }),
        },
        telegramChannel: {
          findMany: jest
            .fn()
            .mockResolvedValue([{ id: 'a', title: 'News', photoUrl: null }]),
        },
        $queryRaw: jest.fn(async () => []),
      };
      const service = new DashboardComparisonService(
        prisma as never,
        {
          require: jest.fn().mockResolvedValue({
            workspaceId: 'w',
            featureIds: ['dashboard', 'channels'],
            permissionKeys: ['channels.view'],
            isOwner: false,
          }),
        } as never,
        {} as never,
        {} as never,
        {} as never,
      );
      await service.comparison('user', {
        dateFrom: '2026-12-01',
        dateTo: '2026-12-31',
      });
      const reachQueries = (
        prisma.$queryRaw.mock.calls as unknown as [
          { sql: string; values: unknown[] },
        ][]
      )
        .map(([query]) => query)
        .filter(
          (query) =>
            query.sql.includes('TelegramPostMetricSnapshot') &&
            query.sql.includes('age(hours'),
        );
      expect(reachQueries).toHaveLength(3);
      for (const query of reachQueries)
        expect(query.values).toContainEqual(now);
    } finally {
      jest.useRealTimers();
    }
  });
});
