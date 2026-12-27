import { readPostcardEvidence } from './dashboard-postcard-evidence';

describe('postcard theory observations', () => {
  it('aligns selected postcard evidence with local comparison labels and actual time bounds', async () => {
    const now = new Date('2026-07-03T22:40:34.120Z');
    const traffic = { periodLinkActivities: jest.fn().mockResolvedValue([[]]) };
    const insights = {
      subscriberChangeForPeriod: jest.fn().mockResolvedValue([]),
    };
    const result = await readPostcardEvidence(
      { crossPromotionPlan: { findMany: jest.fn().mockResolvedValue([]) }, mutualPromotionPostDelivery: { findMany: jest.fn().mockResolvedValue([]) }, mutualPromotionFolderParticipant: { findMany: jest.fn().mockResolvedValue([]) } } as never,
      traffic as never,
      insights as never,
      'workspace',
      [{ id: 'channel', title: 'Fixture' }],
      {
        from: new Date('2026-07-01'),
        to: new Date('2026-07-04T23:59:59.999Z'),
      },
      now,
      'Europe/Warsaw',
      new Map([['channel', 17]]),
    );
    const start = new Date('2026-06-30T22:00:00Z');
    expect(result.selected).toMatchObject({
      channels: [{ id: 'channel', departures: 17 }],
      from: '2026-07-01',
      to: '2026-07-04',
    });
    expect(traffic.periodLinkActivities).toHaveBeenCalledWith(
      'workspace',
      ['channel'],
      [{ from: start, to: now }],
      ['BOT', 'MUTUAL_PROMOTION'],
    );
    expect(insights.subscriberChangeForPeriod).toHaveBeenCalledWith(
      'workspace',
      start,
      now,
      ['channel'],
    );
  });

  it('shows both cohorts without reporting exact values for an incompletely observed source', async () => {
    const from = new Date('2026-11-01'),
      to = new Date('2026-11-30T23:59:59.999Z');
    const prisma = {
      telegramChannelAudienceSnapshot: { aggregate: jest.fn() },
      mutualPromotionFolderParticipant: { findMany: jest.fn().mockResolvedValue([]) },
      crossPromotionPlan: { findMany: jest.fn().mockResolvedValue([]) },
      mutualPromotionPostDelivery: {
        findMany: jest.fn().mockResolvedValue([
          {
            publishedAt: new Date('2026-11-05'),
            deletedAt: null,
            telegramChannelId: 'other',
            managedPost: { telegramPost: { id: 'p-other' } },
            folderPost: { folder: { participants: [{ telegramChannelId: 'control' }, { telegramChannelId: 'other' }] } },
          },
          {
            publishedAt: new Date('2026-11-06'),
            deletedAt: null,
            telegramChannelId: 'control',
            managedPost: { telegramPost: { id: 'p-own' } },
            folderPost: { folder: { participants: [{ telegramChannelId: 'control' }] } },
          },
        ]),
      },
      telegramPostMetricSnapshot: {
        findMany: jest.fn().mockResolvedValue([
          { telegramPostId: 'p-other', collectedAt: new Date('2026-11-30T20:00:00Z'), viewsCount: 400 },
          { telegramPostId: 'p-own', collectedAt: new Date('2026-11-30T20:00:00Z'), viewsCount: 999 },
        ]),
      },
    };
    const traffic = {
      periodLinkActivities: jest.fn().mockResolvedValue([
        [
          {
            channelId: 'postcard',
            kind: 'BOT',
            activity: { joined: 17, departures: 4 },
          },
          { channelId: 'postcard', kind: 'BOT', activity: undefined },
          {
            channelId: 'postcard',
            kind: 'BOT',
            knownCreatedAt: new Date('2026-12-04'),
          },
          {
            channelId: 'control',
            kind: 'MUTUAL_PROMOTION',
            activity: { joined: 2, departures: 1, requests: 4 },
          },
        ],
      ]),
    };
    const insights = {
      subscriberChangeForPeriod: jest.fn().mockResolvedValue([
        {
          telegramChannelId: 'postcard',
          opening: 100,
          closing: 91,
          openingAt: from,
          closingAt: to,
          partial: false,
        },
        {
          telegramChannelId: 'control',
          opening: 150,
          closing: 155,
          openingAt: from,
          closingAt: to,
          partial: false,
        },
      ]),
    };
    const result = await readPostcardEvidence(
      prisma as never,
      traffic as never,
      insights as never,
      'workspace',
      [
        { id: 'postcard', title: '💌 Улюблені листівки 💌' },
        { id: 'control', title: 'Another channel' },
      ],
      { from, to },
      new Date('2026-12-01'),
    );
    expect(result).not.toHaveProperty('months');
    expect(result.selected.channels).toEqual([
      {
        id: 'postcard',
        title: '💌 Улюблені листівки 💌',
        isPostcard: true,
        startSubscribers: 100,
        endSubscribers: 91,
        botJoined: null,
        botLeft: null,
        departures: null,
        vpJoined: null,
        vpLeft: null,
        vpRequests: null,
        vpViews: null,
        vpViewsPostsCounted: null,
        vpViewsPostsTotal: null,
        vpViewsEstimated: false,
        funnel: expect.objectContaining({ change: -9, vpRemaining: null, naturalChange: null }),
      },
      {
        id: 'control',
        title: 'Another channel',
        isPostcard: false,
        startSubscribers: 150,
        endSubscribers: 155,
        botJoined: null,
        botLeft: null,
        departures: null,
        vpJoined: 2,
        vpLeft: 1,
        vpRequests: 4,
        // Only the delivery in ANOTHER channel counts; its own post is excluded.
        vpViews: 400,
        vpViewsPostsCounted: 1,
        vpViewsPostsTotal: 1,
        vpViewsEstimated: false,
        funnel: expect.objectContaining({
          change: 5,
          vpRemaining: 1,
          naturalChange: 4,
          viewsToRequests: 0.01,
          requestsToRemaining: 0.25,
        }),
      },
    ]);
  });

  it('counts direct-plan posts per channel, marks a partial sum and reads once for all channels', async () => {
    const day = (value: number) => new Date(Date.UTC(2026, 10, value));
    const prisma = {
      crossPromotionPlan: {
        findMany: jest.fn().mockResolvedValue([
          {
            targets: [{ telegramChannelId: 'a' }, { telegramChannelId: 'b' }],
            placementPostIds: [
              { managedPostId: 'in-b', telegramChannelId: 'b' },
              { managedPostId: 'in-a', telegramChannelId: 'a' },
              { managedPostId: 'gone', telegramChannelId: 'a' },
            ],
          },
        ]),
      },
      telegramManagedPost: {
        findMany: jest.fn().mockResolvedValue(
          [['in-b', 'tp-b'], ['in-a', 'tp-a'], ['gone', null]].map(([id, tp]) => ({
            id, publishedAt: day(5), deleteAt: null, telegramRemoteStatus: 'PUBLISHED', telegramPost: tp ? { id: tp } : null,
          })),
        ),
      },
      mutualPromotionPostDelivery: { findMany: jest.fn().mockResolvedValue([]) },
      mutualPromotionFolderParticipant: {
        findMany: jest.fn().mockResolvedValue(
          ['a', 'b'].map((telegramChannelId) => ({ telegramChannelId, inviteRequestedAtStart: 0, inviteRequestedAtEnd: 7 })),
        ),
      },
      telegramPostMetricSnapshot: {
        findMany: jest.fn().mockResolvedValue([
          { telegramPostId: 'tp-b', collectedAt: new Date('2026-11-30T20:00:00Z'), viewsCount: 70 },
          { telegramPostId: 'tp-a', collectedAt: new Date('2026-11-30T10:00:00Z'), viewsCount: 30 },
        ]),
      },
    };
    const { selected } = await readPostcardEvidence(
      prisma as never,
      { periodLinkActivities: jest.fn().mockResolvedValue([[]]) } as never,
      { subscriberChangeForPeriod: jest.fn().mockResolvedValue([]) } as never,
      'workspace',
      [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }],
      { from: day(1), to: new Date('2026-11-30T23:59:59.999Z') },
      new Date('2026-12-05'),
    );
    expect(selected.channels).toMatchObject([
      { id: 'a', vpViews: 70, vpViewsPostsCounted: 1, vpViewsPostsTotal: 1, vpViewsEstimated: false, funnel: { viewsToRequests: 0.1 } },
      // One of its two posts has no Telegram post: no ratio over a partial sum.
      { id: 'b', vpViews: 30, vpViewsPostsCounted: 1, vpViewsPostsTotal: 2, vpViewsEstimated: true, funnel: { viewsToRequests: null } },
    ]);
    expect(prisma.crossPromotionPlan.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.telegramManagedPost.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.mutualPromotionPostDelivery.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.telegramPostMetricSnapshot.findMany).toHaveBeenCalledTimes(1);
  });

  it('takes VP requests from VP plan counters when link activity is unobserved', async () => {
    const prisma = {
      crossPromotionPlan: { findMany: jest.fn().mockResolvedValue([]) },
      mutualPromotionPostDelivery: { findMany: jest.fn().mockResolvedValue([]) },
      mutualPromotionFolderParticipant: {
        findMany: jest.fn().mockResolvedValue([
          { telegramChannelId: 'c', inviteRequestedAtStart: 10, inviteRequestedAtEnd: 25 },
        ]),
      },
    };
    const result = await readPostcardEvidence(
      prisma as never,
      { periodLinkActivities: jest.fn().mockResolvedValue([[]]) } as never,
      { subscriberChangeForPeriod: jest.fn().mockResolvedValue([]) } as never,
      'w',
      [{ id: 'c', title: 'Fixture' }],
      { from: new Date('2026-07-01'), to: new Date('2026-07-04T23:59:59.999Z') },
      new Date('2026-07-05T10:00:00Z'),
    );
    expect(result.selected.channels[0].vpRequests).toBe(15);
  });
});
