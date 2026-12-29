import { campaignBotRequestShares } from './bot-request-share';
import { campaignDetailMetrics } from './ad-campaign-detail-metrics';
import { AdCampaignsService } from './ad-campaigns.service';

const d = (day: number) => new Date(Date.UTC(2026, 11, day));
const now = d(30);

type Camp = {
  id: string;
  views: number | null;
  /** `startedAt`; the app leaves it empty for new ads and sets `placement`. */
  from?: Date | null;
  placement?: Date | null;
  to?: Date | null;
  /** Old `AdCampaignBotInviteLink` row; the app no longer writes them. */
  legacy?: boolean;
};
type Delivery = { id: string; views: number | null; at: Date };

/** In-memory prisma: ads of channel `ch`, whose bot link is `botLinkId`. */
function fakePrisma(
  camps: Camp[],
  deliveries: Delivery[],
  botLinkId: string | null = 'bot-link',
) {
  return {
    telegramChannel: {
      findMany: jest.fn(
        async (args: {
          where: { adCampaigns: { some: { id: { in: string[] } } } };
        }) =>
          camps.some((c) => args.where.adCampaigns.some.id.in.includes(c.id))
            ? [
                {
                  id: 'ch',
                  botInviteLinkId: botLinkId,
                  adCampaigns: camps.map((c) => ({
                    id: c.id,
                    sourcePostViews: c.views,
                    excludeFromAnalytics: false,
                    startedAt: c.from ?? null,
                    placementDate: c.placement ?? null,
                    createdAt: d(1),
                    endedAt: c.to ?? null,
                    botInviteLinks: c.legacy
                      ? [{ inviteLinkId: 'legacy-link' }]
                      : [],
                  })),
                },
              ]
            : [],
      ),
    },
    mutualPromotionPostDelivery: {
      findMany: jest.fn(
        async (args: { where: { publishedAt: { gte: Date; lte: Date } } }) =>
          deliveries
            .filter(
              (x) =>
                x.at >= args.where.publishedAt.gte &&
                x.at <= args.where.publishedAt.lte,
            )
            .map((x) => ({
              id: x.id,
              publishedAt: x.at,
              managedPost: { telegramPost: { viewsCount: x.views } },
            })),
      ),
    },
  };
}
const sum = (m: Map<string, number>, ids: string[]) =>
  ids.reduce((s, id) => s + (m.get(id) ?? 0), 0);
const readPeriod = (requests: number) => async () => [{ requests }];

describe('campaignBotRequestShares', () => {
  it('splits the channel bot link between ads created by the app and a VP', async () => {
    // Regression: ads created through the app have no tracking rows and no
    // startedAt, so their share was always 0 and the formula never ran.
    const prisma = fakePrisma(
      [
        { id: 'ad1', views: 1000, placement: d(1), to: d(10) },
        { id: 'ad2', views: 3000, placement: d(2), to: d(9) },
      ],
      [{ id: 'vp1', views: 6000, at: d(5) }],
    );
    const read = jest.fn(async () => [{ requests: 219 }]);
    const { shares } = await campaignBotRequestShares(
      prisma as never,
      'w',
      ['ad1', 'ad2'],
      { now, readPeriod: read },
    );
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith('w', ['bot-link'], d(1), d(10));
    expect([shares.get('ad1'), shares.get('ad2')]).toEqual([22, 66]);
    expect(sum(shares, ['ad1', 'ad2']) + 131).toBe(219); // 131 is the VP share
    expect(shares.get('ad2')! / shares.get('ad1')!).toBe(3); // reach 3000 : 1000
  });

  it('gives the same share when only one ad of the period is requested', async () => {
    const prisma = fakePrisma(
      [
        { id: 'ad1', views: 100, placement: d(1), to: d(10) },
        { id: 'ad2', views: 119, placement: d(1), to: d(10) },
      ],
      [],
    );
    const { shares } = await campaignBotRequestShares(prisma as never, 'w', ['ad1'], {
      now,
      readPeriod: readPeriod(219),
    });
    expect([...shares]).toEqual([['ad1', 100]]);
  });

  it('keeps an ad that has not started yet out of the split', async () => {
    const prisma = fakePrisma(
      [
        { id: 'ad1', views: 100, placement: d(1) },
        { id: 'planned', views: 900, placement: new Date(+now + 86_400_000) },
        // start and end both in the future
        { id: 'booked', views: 900, placement: new Date(+now + 86_400_000), to: new Date(+now + 2 * 86_400_000) },
      ],
      [],
    );
    const { shares } = await campaignBotRequestShares(
      prisma as never,
      'w',
      ['ad1', 'planned', 'booked'],
      { now, readPeriod: readPeriod(40) },
    );
    expect(shares.get('ad1')).toBe(40);
    expect(shares.get('planned') ?? 0).toBe(0);
    expect(shares.get('booked') ?? 0).toBe(0);
  });

  it('splits a legacy tracked link between all ads of its period, no loss', async () => {
    const prisma = fakePrisma(
      [
        { id: 'ad1', views: 100, from: d(1), to: d(10), legacy: true },
        { id: 'other', views: 300, from: d(2), to: d(9) },
      ],
      [],
      null,
    );
    const read = jest.fn(async () => [{ requests: 40 }]);
    const { shares } = await campaignBotRequestShares(
      prisma as never,
      'w',
      ['ad1', 'other'],
      { now, readPeriod: read },
    );
    expect(read).toHaveBeenCalledWith('w', ['legacy-link'], d(1), d(10));
    expect([shares.get('ad1'), shares.get('other')]).toEqual([10, 30]);
  });

  it('reads VP deliveries once per channel, snapshots once per period', async () => {
    const prisma = fakePrisma(
      [
        { id: 'early', views: 100, from: d(1), to: d(3) },
        { id: 'late', views: 100, from: d(20), to: d(25) },
      ],
      [
        { id: 'vp-early', views: 300, at: d(2) },
        { id: 'vp-between', views: 9000, at: d(10) },
      ],
    );
    const read = jest.fn(async () => [{ requests: 40 }]);
    const { shares } = await campaignBotRequestShares(
      prisma as never,
      'w',
      ['early', 'late'],
      { now, readPeriod: read },
    );
    expect(prisma.mutualPromotionPostDelivery.findMany).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(2);
    // vp-between is live in neither period and takes nothing.
    expect([shares.get('early'), shares.get('late')]).toEqual([10, 40]);
  });

  it('splits bot requests between two ads and a real VP delivery of one period, no loss', async () => {
    const prisma = fakePrisma(
      [
        { id: 'ad1', views: 1000, from: d(1), to: d(10) },
        { id: 'ad2', views: 3000, from: d(2), to: d(9) },
      ],
      [{ id: 'vp1', views: 6000, at: d(5) }],
    );
    const { shares } = await campaignBotRequestShares(
      prisma as never,
      'w',
      ['ad1', 'ad2'],
      {
        now,
        readPeriod: readPeriod(219),
      },
    );
    expect(shares.get('ad1')).toBe(22);
    expect(shares.get('ad2')).toBe(66);
    // the VP share (131) is not credited to an ad: ads + VP sum to the bot total
    expect(sum(shares, ['ad1', 'ad2']) + 131).toBe(219);
  });

  it('ignores VP deliveries and ads of other periods', async () => {
    const prisma = fakePrisma(
      [
        { id: 'ad1', views: 100, from: d(1), to: d(3) },
        { id: 'late', views: 100000, from: d(20), to: d(25) },
      ],
      [{ id: 'vp-late', views: 100000, at: d(22) }],
    );
    const { shares } = await campaignBotRequestShares(
      prisma as never,
      'w',
      ['ad1'],
      {
        now,
        readPeriod: readPeriod(50),
      },
    );
    expect(shares.get('ad1')).toBe(50);
  });

  it('handles zero reach and duplicate deliveries without losing requests', async () => {
    const prisma = fakePrisma(
      [{ id: 'ad1', views: 0, from: d(1), to: d(3) }],
      [
        { id: 'vp1', views: 0, at: d(2) },
        { id: 'vp1', views: 0, at: d(2) },
      ],
    );
    const { shares } = await campaignBotRequestShares(
      prisma as never,
      'w',
      ['ad1'],
      {
        now,
        readPeriod: readPeriod(10),
      },
    );
    expect(shares.get('ad1')).toBe(5); // two unique sources (ad, vp), even split
  });

  it('is empty when the channel has no bot link', async () => {
    const prisma = fakePrisma([{ id: 'x', views: 5, placement: d(1) }], [], null);
    const read = jest.fn();
    const { shares } = await campaignBotRequestShares(prisma as never, 'w', ['x'], {
      now,
      readPeriod: read,
    });
    expect(shares.size).toBe(0);
    expect(read).not.toHaveBeenCalled();
  });
});

describe('campaignDetailMetrics bot requests', () => {
  it('credits an ad only with its reach share, not the whole bot total', async () => {
    const prisma = {
      ...fakePrisma(
        [
          { id: 'ad1', views: 100, from: d(1), to: d(10) },
          { id: 'ad2', views: 119, from: d(1), to: d(10) },
        ],
        [],
      ),
      telegramInviteLink: { findMany: jest.fn().mockResolvedValue([]) },
      adCampaignInviteLinkWindow: { findMany: jest.fn().mockResolvedValue([]) },
      $queryRaw: jest.fn().mockResolvedValue([{ requests: 219 }]),
    };
    const { analytics } = await campaignDetailMetrics(prisma as never, {
      id: 'ad1',
      workspaceId: 'w',
      inviteLinks: [],
      requestedCount: 0,
      joinedCount: 0,
      price: 0,
    });
    expect(analytics.requestedCount).toBe(100);
    expect(analytics.requestedCount).toBeLessThan(219);
  });

  it('shows the bot share as its own row so link rows add up to the panel', async () => {
    const prisma = {
      ...fakePrisma([{ id: 'ad1', views: 100, from: d(1), to: d(10) }], []),
      adCampaignInviteLinkWindow: { findMany: jest.fn().mockResolvedValue([]) },
      telegramInviteLinkMember: { findMany: jest.fn().mockResolvedValue([]) },
      $queryRaw: jest.fn().mockResolvedValue([{ requests: 7 }]),
    };
    const { analytics } = await campaignDetailMetrics(prisma as never, {
      id: 'ad1',
      workspaceId: 'w',
      inviteLinks: [{ id: 'l', name: 'link', joinedCount: 20, requestedCount: 25, lastSyncedAt: d(2) }],
      price: 0,
    });
    const rows = analytics.linkFunnels;
    expect(analytics.funnel.requests).toBe(52);
    expect(rows.map((r) => [r.requests, r.subscribers])).toEqual([[45, 20], [7, null]]);
  });

  it('splits a bot link attached to the ad as an ordinary link instead of crediting it whole', async () => {
    const prisma = {
      ...fakePrisma(
        [
          { id: 'ad1', views: 100, placement: d(1), to: d(10) },
          { id: 'ad2', views: 119, placement: d(1), to: d(10) },
        ],
        [],
      ),
      adCampaignInviteLinkWindow: { findMany: jest.fn().mockResolvedValue([]) },
      telegramInviteLinkMember: { findMany: jest.fn().mockResolvedValue([]) },
      $queryRaw: jest.fn().mockResolvedValue([{ requests: 219 }]),
    };
    const { analytics } = await campaignDetailMetrics(prisma as never, {
      id: 'ad1',
      workspaceId: 'w',
      // The bot link is the only attached link; stored counters mirror it.
      requestedCount: 219,
      joinedCount: 50,
      inviteLinks: [
        { id: 'bot-link', name: 'bot', joinedCount: 50, requestedCount: 219, lastSyncedAt: d(2) },
      ],
      price: 0,
    });
    // Only the reach share: neither the link nor the stored counters come back.
    expect(analytics.requestedCount).toBe(100);
    expect(analytics.joinedCount).toBe(0);
  });
});

describe('legacy bot link attached to the ad as an ordinary link', () => {
  it('is split by reach and not counted as the ad own link as well', async () => {
    const prisma = {
      ...fakePrisma(
        [
          { id: 'ad1', views: 100, from: d(1), to: d(10), legacy: true },
          { id: 'ad2', views: 119, from: d(1), to: d(10) },
        ],
        [],
        null,
      ),
      adCampaignInviteLinkWindow: { findMany: jest.fn().mockResolvedValue([]) },
      telegramInviteLinkMember: { findMany: jest.fn().mockResolvedValue([]) },
      $queryRaw: jest.fn().mockResolvedValue([{ requests: 219 }]),
    };
    const { analytics } = await campaignDetailMetrics(prisma as never, {
      id: 'ad1',
      workspaceId: 'w',
      inviteLinks: [
        { id: 'legacy-link', name: 'bot', joinedCount: 0, requestedCount: 219, lastSyncedAt: d(2) },
      ],
      price: 0,
    });
    expect(analytics.requestedCount).toBe(100);
  });
});

describe('bot requests from an ad created through the app to its card', () => {
  /** Runs the real create and returns the row the app writes. */
  async function createThroughApp(id: string, placementDate: string) {
    const create = jest.fn().mockResolvedValue({ id });
    const tx = {
      workspace: { findUnique: jest.fn().mockResolvedValue({ primaryCurrency: 'USD' }) },
      adCampaign: { create },
      telegramChannel: { findMany: jest.fn().mockResolvedValue([]) },
      advertisingSource: { findMany: jest.fn().mockResolvedValue([]) },
      telegramInviteLink: { findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn() },
      adCampaignPromo: { deleteMany: jest.fn() },
      transaction: { upsert: jest.fn() },
    };
    const service = new AdCampaignsService(
      { $queryRaw: jest.fn().mockResolvedValue([]), $transaction: jest.fn(async (run) => run(tx)) } as never,
      { resolveAssignedMemberId: jest.fn().mockResolvedValue({ workspaceId: 'w', assignedMemberId: null }) } as never,
      {} as never,
      { recalculateCampaignAnalytics: jest.fn() } as never,
    );
    jest.spyOn(service, 'findOne').mockResolvedValue({ id });
    await service.create('user', { telegramChannelId: 'ch', date: placementDate } as never);
    return create.mock.calls[0][0].data as { startedAt?: Date; placementDate: Date; endedAt: Date | null };
  }

  it('gives two created ads and a VP shares that add up to the bot requests', async () => {
    const [first, second] = await Promise.all([
      createThroughApp('ad1', d(1).toISOString()),
      createThroughApp('ad2', d(2).toISOString()),
    ]);
    // What the app writes: no startedAt and no bot tracking rows.
    expect(first.startedAt).toBeUndefined();
    expect(first).not.toHaveProperty('botInviteLinks');
    const prisma = {
      ...fakePrisma(
        [
          { id: 'ad1', views: 1000, from: first.startedAt, placement: first.placementDate, to: first.endedAt },
          { id: 'ad2', views: 3000, from: second.startedAt, placement: second.placementDate, to: second.endedAt },
        ],
        [{ id: 'vp1', views: 6000, at: d(5) }],
      ),
      telegramInviteLink: { findMany: jest.fn().mockResolvedValue([]) },
      adCampaignInviteLinkWindow: { findMany: jest.fn().mockResolvedValue([]) },
      $queryRaw: jest.fn().mockResolvedValue([{ requests: 219 }]),
    };
    const card = async (id: string) =>
      (await campaignDetailMetrics(prisma as never, { id, workspaceId: 'w', inviteLinks: [], price: 0 }))
        .analytics.requestedCount;
    expect([await card('ad1'), await card('ad2')]).toEqual([22, 66]);
    expect(22 + 66 + 131).toBe(219); // 131 is the VP share of the same split
  });
});
