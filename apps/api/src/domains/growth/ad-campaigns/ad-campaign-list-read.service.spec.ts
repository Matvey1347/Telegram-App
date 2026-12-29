import { Prisma } from '@prisma/client';
import { AdCampaignListReadService } from './ad-campaign-list-read.service';

describe('AdCampaignListReadService', () => {
  it.each([
    ['cost_desc', 1, 'usd', 738],
    ['cost_asc', 1, 'uah', 700],
    ['cost_desc', 3, 'cad', 15],
  ] as const)('sorts %s by dated spend before reading page %s', async (sort, page, id, spend) => {
    const placed = new Date('2026-08-15T00:00:00Z');
    const started = new Date('2026-08-14T00:00:00Z');
    const created = new Date('2026-08-01T00:00:00Z');
    const rows = [
      { id: 'usd', price: new Prisma.Decimal(18), priceInPrimaryCurrency: 540, currency: 'USD' },
      { id: 'uah', price: new Prisma.Decimal(700), priceInPrimaryCurrency: 700, currency: 'UAH' },
      { id: 'cad', price: new Prisma.Decimal(15), priceInPrimaryCurrency: 1200, currency: 'CAD' },
    ].map((row) => ({
      ...row,
      placementDate: placed,
      startedAt: started,
      createdAt: created,
      telegramChannel: {},
      inviteLinks: [],
      inviteLinkWindows: [],
      promos: [],
      advertisingTelegramChannels: [],
      advertisingChannels: [],
    }));
    const findMany = jest.fn(({ where }: { where: { id: { in: string[] } } }) =>
      Promise.resolve(rows.filter((row) => where.id.in.includes(row.id))),
    );
    const prepareHistoricalRateSources = jest.fn().mockResolvedValue(
      new Map([[placed.toISOString(), { getRate: (currency: string) => currency === 'USD' ? 41 : null }]]),
    );
    const service = new AdCampaignListReadService(
      { telegramChannel: { findMany: async () => [] }, adCampaign: { findMany }, $queryRaw: jest.fn().mockResolvedValueOnce(rows).mockResolvedValue([]) } as never,
      { resolveWorkspaceIdForUser: () => 'workspace' } as never,
      { prepareHistoricalRateSources } as never,
    );

    const result = await service.findAll('user', { sort, page, pageSize: 1, displayCurrency: 'UAH' });

    expect(result.pagination.totalItems).toBe(3);
    expect(result.items).toMatchObject([
      { id, resultMoney: { spend, rateUnavailable: id === 'cad' } },
    ]);
    expect(prepareHistoricalRateSources).toHaveBeenNthCalledWith(1, 'workspace', [placed, placed]);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { workspaceId: 'workspace', id: { in: [id] } } }),
    );
  });

  it('credits a list row with its reach share of the channel bot link, not the whole link', async () => {
    const placementDate = new Date('2026-07-14T12:00:00Z');
    const ad = (id: string, sourcePostViews: number) => ({
      id, sourcePostViews, excludeFromAnalytics: false, startedAt: null, placementDate, createdAt: placementDate, endedAt: null, botInviteLinks: [],
    });
    const row = {
      ...ad('campaign', 100),
      price: 0,
      currency: 'USD',
      telegramChannel: {},
      // The app writes no bot tracking rows; the bot link is also attached as an ordinary link.
      inviteLinks: [
        { id: 'bot', joinedCount: 0, requestedCount: 219, lastSyncedAt: placementDate },
        { id: 'own', joinedCount: 0, requestedCount: 5, lastSyncedAt: placementDate },
      ],
      inviteLinkWindows: [],
      promos: [],
      advertisingTelegramChannels: [],
      advertisingChannels: [],
    };
    const service = new AdCampaignListReadService(
      {
        workspace: { findUniqueOrThrow: () => ({ primaryCurrency: 'USD' }) },
        telegramChannel: {
          findMany: async () => [{ id: 'ch', botInviteLinkId: 'bot', adCampaigns: [ad('campaign', 100), ad('other', 119)] }],
        },
        mutualPromotionPostDelivery: { findMany: async () => [] },
        adCampaign: { findMany: () => [row], count: () => 1 },
        $queryRaw: () => [{ requests: 219 }],
      } as never,
      { resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1') } as never,
      { prepareHistoricalRateSources: jest.fn().mockResolvedValue(new Map()) } as never,
    );
    const result = await service.findAll('user-1', { page: 1 });
    expect(result.items[0].analytics.requestedCount).toBe(105); // 5 own + 100 of 219
  });

  it.each([
    ['UAH', 41, 738, 8.2, 4.1, false],
    ['USD', 1, 18, 0.2, 0.1, false],
    ['UAH', null, 18, 0.2, 0.1, true],
  ] as const)(
    'values USD results for a %s display with rate %s',
    async (displayCurrency, rate, spend, cpa, peakCpa, rateUnavailable) => {
      const date = new Date('2026-07-14T12:00:00Z');
      const row = {
        id: 'campaign',
        price: 18,
        currency: 'USD',
        createdAt: date,
        telegramChannel: { kpiCurrency: 'USD', targetCpa: 0.3 },
        inviteLinks: [{ id: 'link', joinedCount: 90, requestedCount: 0 }],
        inviteLinkWindows: [],
        promos: [],
        advertisingTelegramChannels: [],
        advertisingChannels: [],
      };
      const source = { getRate: () => Promise.resolve(rate) };
      const loadRates = jest
        .fn()
        .mockResolvedValue(new Map([[date.toISOString(), source]]));
      const service = new AdCampaignListReadService(
        {
          workspace: { findUniqueOrThrow: () => ({ primaryCurrency: 'UAH' }) },
          telegramChannel: { findMany: async () => [] }, adCampaign: { findMany: () => [row], count: () => 1 },
          $queryRaw: () => [{ adCampaignId: row.id, peakTotalAttributed: 180, subscribed: 120n, remaining: 90n }],
        } as never,
        {
          resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
        } as never,
        { prepareHistoricalRateSources: loadRates } as never,
      );
      const query =
        displayCurrency === 'USD' ? { displayCurrency, page: 1 } : {};
      const result = await service.findAll('user-1', query);
      // All requests approved: the funnel still counts them (pending is 0).
      expect(result.items[0].analytics.funnel).toMatchObject({ requests: 90, requestsToSubscribers: 1 });
      expect(result.items[0].unsubscribes).toEqual({ subscribed: 120, left: 30, percent: 25 });
      expect(result.items[0]).toMatchObject({
        price: 18,
        currency: 'USD',
        resultMoney: {
          currency: rateUnavailable ? 'USD' : displayCurrency,
          rateUnavailable,
          spend,
          cpa,
          peakCpa,
          kpi: rateUnavailable
            ? null
            : { status: 'good', targetCpa: 0.3 * (rate ?? 1) },
        },
      });
      expect(loadRates).toHaveBeenCalledTimes(
        displayCurrency === 'UAH' ? 1 : 0,
      );
    },
  );

  it('uses a compact, workspace-scoped list read with bounded operations', async () => {
    type ListQuery = {
      where: { workspaceId: string };
      select: Record<string, unknown> & {
        inviteLinks: Record<string, unknown>;
      };
    };
    let query: ListQuery | undefined;
    const findMany = jest.fn((value: ListQuery) => {
      query = value;
      return Promise.resolve([]);
    });
    const prisma = {
      adCampaign: {
        findMany,
        count: jest.fn().mockResolvedValue(0),
      },
      telegramChannel: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const workspaceService = {
      resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
    };
    const service = new AdCampaignListReadService(
      prisma as never,
      workspaceService as never,
    );

    await expect(service.findAll('user-1')).resolves.toMatchObject({
      items: [],
      pagination: { totalItems: 0 },
    });

    if (!query) throw new Error('Expected campaign list query');
    expect(query.where).toEqual(
      expect.objectContaining({ workspaceId: 'workspace-1' }),
    );
    expect(query.select).not.toHaveProperty('account');
    expect(query.select).not.toHaveProperty('admissionAnalytics');
    expect(query.select).not.toHaveProperty('botInviteLinks');
    expect(query.select.inviteLinks).toHaveProperty('select');
    expect(query.select.inviteLinks).not.toHaveProperty('include');
    expect(workspaceService.resolveWorkspaceIdForUser).toHaveBeenCalledTimes(1);
    expect(prisma.adCampaign.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.adCampaign.count).toHaveBeenCalledTimes(1);
    expect(prisma.telegramChannel.findMany).not.toHaveBeenCalled();
  });

  it('uses three bounded campaign reads for globally filtered and sorted pages', async () => {
    const whereByOperation: unknown[] = [];
    let listOperation:
      | { where: unknown; select: Record<string, unknown> }
      | undefined;
    const prisma = {
      adCampaign: {
        findMany: jest.fn(
          (query: { where: unknown; select: Record<string, unknown> }) => {
            listOperation = query;
            return Promise.resolve([]);
          },
        ),
        count: jest.fn((query: { where: unknown }) => {
          whereByOperation.push(query.where);
          return Promise.resolve(120);
        }),
      },
      telegramChannel: { findMany: jest.fn().mockResolvedValue([]) },
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'campaign-51' }]),
    };
    const service = new AdCampaignListReadService(
      prisma as never,
      {
        resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
      } as never,
    );

    const result = await service.findAll('user-1', {
      page: 2,
      pageSize: 50,
      search: 'source title',
      dateFrom: '2026-08-01',
      dateTo: '2026-08-31',
      sort: 'date_desc',
    });

    expect(result.pagination).toEqual(
      expect.objectContaining({ page: 2, totalItems: 120 }),
    );
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.adCampaign.count).toHaveBeenCalledTimes(1);
    expect(prisma.adCampaign.findMany).toHaveBeenCalledTimes(1);
    expect(listOperation?.where).toEqual({
      workspaceId: 'workspace-1',
      id: { in: ['campaign-51'] },
    });
    expect(listOperation?.select).toBeDefined();
    expect(whereByOperation[0]).toEqual(
      expect.objectContaining({ workspaceId: 'workspace-1' }),
    );
    expect(prisma.telegramChannel.findMany).not.toHaveBeenCalled();
  });
});
