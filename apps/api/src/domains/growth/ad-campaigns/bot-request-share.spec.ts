import { campaignBotRequestShares } from './bot-request-share';
import { campaignDetailMetrics } from './ad-campaign-detail-metrics';

const d = (day: number) => new Date(Date.UTC(2026, 11, day));
const now = d(30);

type Camp = {
  id: string;
  views: number | null;
  from: Date;
  to: Date | null;
  tracked?: boolean;
};
type Delivery = { id: string; views: number | null; at: Date };

/** In-memory prisma that applies the same filters as the real queries. */
function fakePrisma(camps: Camp[], deliveries: Delivery[]) {
  return {
    adCampaignBotInviteLink: {
      findMany: jest.fn(async (args: { where: { adCampaignId?: unknown } }) =>
        camps
          .filter((c) => c.tracked)
          .map((c) => ({
            adCampaignId: c.id,
            inviteLinkId: 'bot-link',
            inviteLink: { telegramChannelId: 'ch' },
            adCampaign: { startedAt: c.from, endedAt: c.to },
          }))
          .filter((row) => !args.where.adCampaignId || true),
      ),
    },
    adCampaign: {
      findMany: jest.fn(
        async (args: {
          where: { startedAt: { lte: Date }; OR: { endedAt: unknown }[] };
        }) => {
          const to = args.where.startedAt.lte;
          const from = (args.where.OR[1].endedAt as { gte: Date }).gte;
          return camps
            .filter((c) => c.from <= to && (!c.to || c.to >= from))
            .map((c) => ({ id: c.id, sourcePostViews: c.views }));
        },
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
  it('splits bot requests between two ads and a real VP delivery of one period, no loss', async () => {
    const prisma = fakePrisma(
      [
        { id: 'ad1', views: 1000, from: d(1), to: d(10), tracked: true },
        { id: 'ad2', views: 3000, from: d(2), to: d(9), tracked: true },
      ],
      [{ id: 'vp1', views: 6000, at: d(5) }],
    );
    const shares = await campaignBotRequestShares(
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
        { id: 'ad1', views: 100, from: d(1), to: d(3), tracked: true },
        { id: 'late', views: 100000, from: d(20), to: d(25) },
      ],
      [{ id: 'vp-late', views: 100000, at: d(22) }],
    );
    const shares = await campaignBotRequestShares(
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
      [{ id: 'ad1', views: 0, from: d(1), to: d(3), tracked: true }],
      [
        { id: 'vp1', views: 0, at: d(2) },
        { id: 'vp1', views: 0, at: d(2) },
      ],
    );
    const shares = await campaignBotRequestShares(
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

  it('is empty for campaigns without a tracked bot link', async () => {
    const prisma = {
      adCampaignBotInviteLink: { findMany: jest.fn().mockResolvedValue([]) },
    };
    expect(
      (await campaignBotRequestShares(prisma as never, 'w', ['x'])).size,
    ).toBe(0);
  });
});

describe('campaignDetailMetrics bot requests', () => {
  it('credits an ad only with its reach share, not the whole bot total', async () => {
    const prisma = {
      ...fakePrisma(
        [
          { id: 'ad1', views: 100, from: d(1), to: d(10), tracked: true },
          { id: 'ad2', views: 119, from: d(1), to: d(10), tracked: true },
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
      ...fakePrisma([{ id: 'ad1', views: 100, from: d(1), to: d(10), tracked: true }], []),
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
});
