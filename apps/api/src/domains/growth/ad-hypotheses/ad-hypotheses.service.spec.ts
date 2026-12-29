import { AdHypothesesService } from './ad-hypotheses.service';
import { AdSystemHypothesesService } from './ad-system-hypotheses.service';

describe('AdHypothesesService', () => {
  const resolveWorkspaceIdForUser = jest.fn();
  const findMany = jest.fn();
  const findFirst = jest.fn();
  const count = jest.fn();
  const transaction = jest.fn();
  const channelFindMany = jest.fn();
  const channelFindFirst = jest.fn();
  const networkFindMany = jest.fn();
  const networkFindFirst = jest.fn();
  const campaignFindMany = jest.fn();
  const snapshotFindMany = jest.fn();
  const prepareHistoricalRateSources = jest.fn();
  const queryRaw = jest.fn();
  const windowFindMany = jest.fn();
  const membershipGroupBy = jest.fn();
  const snapshotGroupBy = jest.fn();

  const prisma = {
    adHypothesis: {
      findMany,
      findFirst,
      count,
    },
    telegramChannel: {
      // The bot-request split reads channels with their ads; no channel here has a bot link.
      findMany: (args: { select?: { adCampaigns?: unknown } }) =>
        args?.select?.adCampaigns ? Promise.resolve([]) : channelFindMany(args),
      findFirst: channelFindFirst,
    },
    telegramChannelNetwork: {
      findMany: networkFindMany,
      findFirst: networkFindFirst,
    },
    adCampaign: { findMany: campaignFindMany },
    telegramInviteLinkSnapshot: { findMany: snapshotFindMany, groupBy: snapshotGroupBy },
    telegramInviteLinkMember: { groupBy: membershipGroupBy },
    $transaction: transaction,
    $queryRaw: queryRaw,
    adCampaignInviteLinkWindow: { findMany: windowFindMany },
  };

  const workspaceService = {
    resolveWorkspaceIdForUser,
  };

  let service: AdHypothesesService;

  beforeEach(() => {
    jest.clearAllMocks();
    resolveWorkspaceIdForUser.mockResolvedValue('ws-1');
    channelFindMany.mockResolvedValue([]);
    channelFindFirst.mockResolvedValue(null);
    networkFindMany.mockResolvedValue([]);
    networkFindFirst.mockResolvedValue(null);
    campaignFindMany.mockResolvedValue([]);
    snapshotFindMany.mockResolvedValue([]);
    queryRaw.mockReset().mockResolvedValue([]);
    membershipGroupBy.mockReset().mockResolvedValue([]);
    snapshotGroupBy.mockReset().mockResolvedValue([]);
    findMany.mockResolvedValue([
      {
        id: 'hyp-1',
        name: 'Hypothesis 1',
        description: null,
        status: 'testing',
        conclusion: null,
        iconId: null,
        icon: null,
        telegramChannelId: 'channel-1',
        telegramChannel: { id: 'channel-1', title: 'Channel 1' },
        createdAt: new Date('2026-07-29T08:00:00.000Z'),
        updatedAt: new Date('2026-07-29T08:00:00.000Z'),
        assignedMemberId: 'member-1',
        assignedMember: null,
        createdByUserId: 'user-1',
        createdByUser: null,
        campaigns: [],
      },
    ]);
    count.mockResolvedValue(1);
    transaction.mockRejectedValue(new Error('should not use transaction'));
    service = new AdHypothesesService(
      prisma as never,
      workspaceService as never,
      new AdSystemHypothesesService(prisma as never, { prepareHistoricalRateSources } as never),
    );
  });

  it.each([41, null])('values hypothesis spend at the placement date (rate %s)', async (rate) => {
    const placementDate = new Date('2026-07-26T08:00:00Z');
    const dateFields = {
      placementDate,
      startedAt: new Date('2026-07-25T08:00:00Z'),
      createdAt: new Date('2026-07-24T08:00:00Z'),
      joinedCount: 2,
    };
    const foreign = { ...dateFields, id: 'foreign', currency: 'USD', price: 18, priceInPrimaryCurrency: 540 };
    const local = { ...dateFields, id: 'local', currency: 'UAH', price: 62, priceInPrimaryCurrency: 62 };
    findMany.mockResolvedValue([{
      id: 'hypothesis',
      campaigns: [{ adCampaign: foreign }, { adCampaign: local }],
    }]);
    prepareHistoricalRateSources.mockResolvedValue(
      new Map([[placementDate.toISOString(), { getRate: () => rate }]]),
    );

    const result = await service.list('user-1', { displayCurrency: 'UAH' });

    expect(prepareHistoricalRateSources).toHaveBeenCalledWith('ws-1', [placementDate]);
    expect(prepareHistoricalRateSources).toHaveBeenCalledTimes(1);
    expect(result.items[0].summary).toMatchObject({
      displayCurrency: 'UAH',
      totalSpendDisplay: rate === null ? null : 800,
      avgCpaDisplay: rate === null ? null : 200,
      displaySpendByCurrency: rate === null
        ? [{ currency: 'UAH', amount: '62' }, { currency: 'USD', amount: '18', rateUnavailable: true }]
        : [{ currency: 'UAH', amount: '800' }],
    });
  });

  it.each([false, true])('classifies average CPA and values campaign KPI (invite window: %s)', async (windowed) => {
    const placementDate = new Date('2026-07-26T08:00:00Z');
    const telegramChannel = { id: 'channel', kpiCurrency: 'USD', targetCpa: 1, stopCpa: 3 };
    const campaign = (id: string, price: number, joinedCount: number) => ({
      id, price, priceInPrimaryCurrency: price, currency: 'USD',
      joinedCount, placementDate, telegramChannel,
      inviteLinks: [{ id: `${id}-link`, joinedCount: windowed ? 500 : joinedCount, requestedCount: 0 }],
    });
    const hypothesis = {
      id: 'hypothesis', telegramChannel,
      campaigns: [campaign('cheap-1', 1, 1), campaign('cheap-2', 1, 1), campaign('expensive', 100, 10)]
        .map((adCampaign) => ({ adCampaign })),
    };
    findMany.mockResolvedValueOnce([hypothesis]);
    findFirst.mockResolvedValueOnce(hypothesis);
    const peaks = [{
      adCampaignId: 'expensive', peakJoinedCount: 20,
      peakRequestedCount: 0, peakTotalAttributed: 20,
    }];
    // Raw reads: which windows are effective, then the peaks of campaigns without one.
    queryRaw.mockImplementation((query: TemplateStringsArray | { sql: string }) =>
      Promise.resolve('sql' in query ? peaks : windowed ? [['cheap-1', 1], ['cheap-2', 1], ['expensive', 10]].map(([id, joinedCount]) => ({
        adCampaignId: id, inviteLinkId: `${id}-link`, joinedCount, pendingCount: 0, fromDate: null, currentRequests: false, timezone: 'UTC',
      })) : []));
    windowFindMany.mockResolvedValue([['cheap-1', 1], ['cheap-2', 1], ['expensive', 10]].map(([id, joinedCount]) => ({
      adCampaignId: id, inviteLinkId: `${id}-link`, joinedCount, pendingCount: 0, inviteLink: { memberLimit: null },
    })));
    prepareHistoricalRateSources.mockResolvedValue(new Map([
      [placementDate.toISOString(), { getRate: () => 40 }],
    ]));

    const list = await service.list('user-1', { displayCurrency: 'UAH' });
    expect(list.items[0].summary).toMatchObject({ avgCpaDisplay: 340, kpiStatus: 'bad' });
    const detail = await service.getById('user-1', 'hypothesis', 'UAH');
    expect(detail.summary).toMatchObject({ avgCpaDisplay: 340, kpiStatus: 'bad' });
    expect(detail).toHaveProperty('campaigns.2.resultMoney', expect.objectContaining({
      currency: 'UAH', cpa: 400, peakCpa: windowed ? null : 200,
      kpi: expect.objectContaining({ targetCpa: 40, stopCpaFrom: 120, status: 'bad' }),
    }));
  });

  it('lists hypotheses without wrapping read queries in a Prisma transaction', async () => {
    await expect(
      service.list('user-1', { page: 1, pageSize: 20 }),
    ).resolves.toEqual({
      items: [
        expect.objectContaining({
          id: 'hyp-1',
          name: 'Hypothesis 1',
          campaignsCount: 0,
        }),
      ],
      pagination: {
        page: 1,
        pageSize: 20,
        totalItems: 1,
        totalPages: 1,
        hasNextPage: false,
        hasPreviousPage: false,
      },
    });

    expect(transaction).not.toHaveBeenCalled();
    type ListOperation = {
      where: unknown;
      select: Record<string, unknown>;
      skip: number;
      take: number;
    };
    const listOperation = (
      findMany.mock.calls as unknown as Array<[ListOperation]>
    )[0][0];
    expect(listOperation.where).toEqual({
      workspaceId: 'ws-1',
      telegramChannel: {
        is: { archivedAt: null, adminLinks: { some: {} } },
      },
    });
    expect(listOperation.skip).toBe(0);
    expect(listOperation.take).toBe(20);
    expect(listOperation.select).not.toHaveProperty('createdByUser');
    expect(JSON.stringify(listOperation.select)).toContain('"adCampaign"');
    expect(JSON.stringify(listOperation.select)).not.toContain(
      '"admissionAnalytics"',
    );
    expect(count).toHaveBeenCalledWith({
      where: {
        workspaceId: 'ws-1',
        telegramChannel: {
          is: { archivedAt: null, adminLinks: { some: {} } },
        },
      },
    });
  });

  it('shows system hypotheses only for scopes that contain campaigns', async () => {
    findMany.mockResolvedValue([]);
    count.mockResolvedValue(0);
    const channel = {
      id: 'channel-1',
      title: 'Channel 1',
      username: 'channel_one',
      photoUrl: null,
      targetCpaFrom: null,
      targetCpa: null,
      acceptableCpaFrom: null,
      acceptableCpa: null,
      stopCpaFrom: null,
      stopCpa: null,
      assignedMemberId: null,
      assignedMember: null,
      createdAt: new Date('2026-07-01T00:00:00.000Z'),
      updatedAt: new Date('2026-07-02T00:00:00.000Z'),
    };
    channelFindMany.mockResolvedValue([channel]);
    networkFindMany.mockResolvedValue([
      {
        id: 'network-1',
        name: 'Network 1',
        iconId: null,
        icon: null,
        assignedMemberId: null,
        assignedMember: null,
        createdAt: channel.createdAt,
        updatedAt: channel.updatedAt,
        channels: [{ telegramChannelId: channel.id }],
      },
    ]);
    campaignFindMany.mockResolvedValue([
      {
        id: 'campaign-1',
        telegramChannelId: channel.id,
        title: 'Campaign 1',
        status: 'active',
        currency: 'USD',
        price: 10,
        priceInPrimaryCurrency: 10,
        joinedCount: 1,
        newSubscribers: 1,
        leftCount: 0,
        sourcePostViews: null,
        activeSubscribersFromAd: null,
        activeCpa: null,
        activeRate: null,
        retention7d: null,
        overallStatus: null,
        analyticsLastCalculatedAt: null,
        excludeFromAnalytics: false,
        telegramChannel: channel,
        inviteLinks: [],
        advertisingTelegramChannels: [],
        advertisingChannels: [],
      },
    ]);

    const result = await service.list('user-1', { page: 1, pageSize: 20 });

    const rows = result.items as Array<{
      id: string;
      telegramChannelId?: string;
      systemScope?: { kind: string };
    }>;
    expect(rows.find((row) => row.id === 'system:all-channels')).toEqual(
      expect.objectContaining({ iconPresentation: expect.objectContaining({ id: 'telegram-system-all-network', type: 'image' }) }),
    );
    expect(
      rows.some(
        (row) =>
          row.id === 'system:channel:channel-1' &&
          row.telegramChannelId === 'channel-1',
      ),
    ).toBe(true);

    expect(channelFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          workspaceId: 'ws-1',
          archivedAt: null,
          adminLinks: { some: {} },
        },
      }),
    );
    expect(networkFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          channels: expect.objectContaining({
            where: {
              telegramChannel: {
                archivedAt: null,
                adminLinks: { some: {} },
              },
            },
          }),
        }),
      }),
    );
    expect(campaignFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          workspaceId: 'ws-1',
          telegramChannel: {
            archivedAt: null,
            adminLinks: { some: {} },
          },
        },
      }),
    );
    expect(
      rows.some(
        (row) =>
          row.id === 'system:network:network-1' &&
          row.systemScope?.kind === 'network',
      ),
    ).toBe(true);
  });

  it('summarizes observed link members for channel, network and all-channel rows', async () => {
    const channel = { id: 'channel-1', title: 'Channel', createdAt: new Date(), updatedAt: new Date() };
    channelFindMany.mockResolvedValue([channel]);
    networkFindMany.mockResolvedValue([{ id: 'network', name: 'Network', channels: [{ telegramChannelId: channel.id }] }]);
    campaignFindMany.mockResolvedValue([{ id: 'campaign', title: 'Campaign', currency: 'USD',
      telegramChannel: channel, inviteLinks: [{ id: 'link', joinedCount: 8, requestedCount: 0, joinedObserved: true, requestedObserved: true }] }]);
    membershipGroupBy.mockResolvedValue([
      { inviteLinkId: 'link', leftAt: null, _count: { _all: 8 } },
      { inviteLinkId: 'link', leftAt: new Date(), _count: { _all: 2 } },
    ]);
    findMany.mockResolvedValue([]);
    count.mockResolvedValue(0);
    const result = await service.list('user-1', { pageSize: 20 });
    expect(result.items).toHaveLength(3);
    for (const row of result.items as any[]) {
      expect(row.summary).toMatchObject({ observedMembershipJoined: 10, observedMembershipLeft: 2, membershipIncomplete: true, membershipEstimated: false });
    }
    expect(snapshotGroupBy).not.toHaveBeenCalled();
  });

  it('does not use whole-link observations for a campaign with a narrowed window', async () => {
    const channel = { id: 'channel-1', title: 'Channel', createdAt: new Date(), updatedAt: new Date() };
    channelFindMany.mockResolvedValue([channel]);
    campaignFindMany.mockResolvedValue([{ id: 'campaign', title: 'Campaign', currency: 'USD',
      telegramChannel: channel, inviteLinks: [{ id: 'link', joinedCount: 8, requestedCount: 0, joinedObserved: true, requestedObserved: true }] }]);
    queryRaw.mockResolvedValue([{ adCampaignId: 'campaign', inviteLinkId: 'link', joinedCount: 8, pendingCount: 0, fromDate: null, currentRequests: false, timezone: 'UTC' }]);
    membershipGroupBy.mockResolvedValue([
      { inviteLinkId: 'link', leftAt: null, _count: { _all: 8 } },
      { inviteLinkId: 'link', leftAt: new Date(), _count: { _all: 2 } },
    ]);
    findMany.mockResolvedValue([]);
    count.mockResolvedValue(0);
    const result = await service.list('user-1', { pageSize: 20 });
    expect(result.items).toHaveLength(2);
    expect(membershipGroupBy).not.toHaveBeenCalled();
    expect(snapshotGroupBy).not.toHaveBeenCalled();
    for (const row of result.items as any[]) {
      expect(row.summary).toMatchObject({ observedMembershipJoined: null, observedMembershipLeft: null });
    }
  });

  it('uses one workspace-scoped search predicate for hypothesis data and count', async () => {
    let findWhere: unknown;
    let countWhere: unknown;
    findMany.mockImplementation((query: { where: unknown }) => {
      findWhere = query.where;
      return Promise.resolve([]);
    });
    count.mockImplementation((query: { where: unknown }) => {
      countWhere = query.where;
      return Promise.resolve(0);
    });
    await service.list('user-1', { search: 'scale' });

    expect(findWhere).toBe(countWhere);
    expect(JSON.stringify(findWhere)).toContain('"workspaceId":"ws-1"');
    expect(JSON.stringify(findWhere)).toContain('"conclusion"');
    expect(JSON.stringify(findWhere)).toContain('"telegramChannel"');
    expect(JSON.stringify(findWhere)).toContain('"campaigns"');
  });

  it('returns a real trend for an active-channel system hypothesis', async () => {
    channelFindFirst.mockResolvedValue({ id: 'channel-1', title: 'Channel 1' });
    campaignFindMany.mockResolvedValue([
      {
        id: 'campaign-1',
        telegramChannelId: 'channel-1',
        inviteLinks: [
          {
            id: 'link-1',
            name: 'Main link',
            url: 'https://t.me/+main',
            joinedCount: 8,
            requestedCount: 0,
            isRevoked: false,
          },
        ],
      },
    ]);
    snapshotFindMany.mockResolvedValue([
      {
        adCampaignId: 'campaign-1',
        inviteLinkId: 'link-1',
        syncedAt: new Date('2026-09-13T10:00:00.000Z'),
        joinedCount: 10,
        requestedCount: 0,
        isRevoked: false,
      },
      {
        adCampaignId: 'campaign-1',
        inviteLinkId: 'link-1',
        syncedAt: new Date('2026-09-13T11:00:00.000Z'),
        joinedCount: 8,
        requestedCount: 0,
        isRevoked: false,
      },
    ]);

    const result = (await service.inviteLinkHistory(
      'user-1',
      'system:channel:channel-1',
    )) as {
      hypothesis: { id: string; name: string };
      summary: {
        currentTotalAttributed: number;
        peakTotalAttributed: number;
        drawdownFromPeak: number;
        campaignsCount: number;
      };
    };
    expect(result.hypothesis).toEqual({
      id: 'system:channel:channel-1',
      name: 'Channel 1',
    });
    expect(result.summary).toMatchObject({
      currentTotalAttributed: 8,
      peakTotalAttributed: 10,
      drawdownFromPeak: 2,
      campaignsCount: 1,
    });
    type CampaignQuery = {
      where: { workspaceId: string; telegramChannelId: { in: string[] } };
    };
    const campaignCalls = campaignFindMany.mock.calls as unknown as Array<
      [CampaignQuery]
    >;
    expect(campaignCalls.at(-1)?.[0].where).toMatchObject({
      workspaceId: 'ws-1',
      telegramChannel: {
        archivedAt: null,
        adminLinks: { some: {} },
      },
      telegramChannelId: { in: ['channel-1'] },
    });
    expect(channelFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'channel-1',
          workspaceId: 'ws-1',
          archivedAt: null,
          adminLinks: { some: {} },
        },
      }),
    );
  });

  it('rejects unknown system hypothesis ids without querying campaigns', async () => {
    await expect(
      service.inviteLinkHistory('user-1', 'system:unknown'),
    ).rejects.toThrow('System hypothesis not found');
    expect(campaignFindMany).not.toHaveBeenCalled();
  });
});
