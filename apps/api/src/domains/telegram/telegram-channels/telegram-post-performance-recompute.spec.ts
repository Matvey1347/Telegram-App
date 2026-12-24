import { recomputeTelegramPostPerformanceBatch } from './telegram-post-performance-recompute';

const now = new Date('2026-12-22T12:00:00Z');
const posts = Array.from({ length: 120 }, (_, index) => ({
  id: `post-${index}`,
  telegramChannelId: 'channel-1',
  telegramMessageId: String(index),
  text: `Post ${index}`,
  formattedText: null,
  postDate: new Date(now.getTime() - (index + 48) * 60 * 60 * 1000),
  viewsCount: 100,
  reactionsCount: 1,
  forwardsCount: 1,
  commentsCount: 0,
  hasMedia: false,
  mediaKind: null,
  imageUrls: [],
  excludeFromAnalytics: false,
  performance: null,
  metricSnapshots: [],
  adSalePlacements: [],
  managedPosts: [],
}));

/** Production closes a transaction after 5 s: about 40 ms per remote upsert leaves room for ~120 rows at most. */
function prismaWithTransactionLimit(limit: number) {
  const saved: string[] = [];
  return {
    saved,
    prisma: {
      telegramPost: { findMany: jest.fn().mockResolvedValue(posts) },
      telegramPostPerformance: {
        upsert: jest.fn(
          ({
            where,
          }: {
            where: { telegramPostId: string };
            create?: unknown;
          }) => where.telegramPostId,
        ),
      },
      $queryRaw: jest.fn().mockResolvedValue([]),
      $transaction: jest.fn((operations: string[]) => {
        if (operations.length > limit)
          return Promise.reject(new Error('Transaction API error: expired'));
        saved.push(...operations);
        return Promise.resolve(operations);
      }),
    },
  };
}

const settings = [
  { telegramChannelId: 'channel-1', workspaceId: 'ws', timezone: 'UTC' },
];

describe('recomputeTelegramPostPerformanceBatch', () => {
  it('saves a full channel batch although one transaction cannot hold it', async () => {
    const { prisma, saved } = prismaWithTransactionLimit(50);

    await expect(
      recomputeTelegramPostPerformanceBatch(prisma as never, settings, [], now),
    ).resolves.toBe(120);

    expect(new Set(saved).size).toBe(120);
  });

  it('fills the backlog from the newest posts', async () => {
    const { prisma } = prismaWithTransactionLimit(50);

    await recomputeTelegramPostPerformanceBatch(
      prisma as never,
      settings,
      [],
      now,
    );

    expect(prisma.telegramPost.findMany.mock.calls[0][0]).toMatchObject({
      orderBy: { postDate: 'desc' },
    });
  });

  // Incident 2026-12-23: 500 posts with their whole snapshot history, rescanned
  // for every pair of posts, blocked the API process for about 20 seconds.
  it('does not load whole snapshot histories or rescan them for every pair of posts', async () => {
    const { prisma } = prismaWithTransactionLimit(50);
    let reads = 0;
    const snapshots = posts.map((post) => {
      const collectedAt = new Date(post.postDate.getTime() + 24 * 3_600_000);
      const time = collectedAt.getTime();
      collectedAt.getTime = () => {
        reads += 1;
        return time;
      };
      return {
        telegramPostId: post.id,
        collectedAt,
        viewsCount: 100,
        reactionsCount: 1,
        forwardsCount: 1,
        commentsCount: 0,
      };
    });
    prisma.$queryRaw.mockResolvedValue(snapshots);

    await recomputeTelegramPostPerformanceBatch(
      prisma as never,
      settings,
      [],
      now,
    );

    const queries = prisma.telegramPost.findMany.mock.calls as Array<
      [{ select: object }]
    >;
    for (const [args] of queries)
      expect(args.select).not.toHaveProperty('metricSnapshots');
    // Every post is scored against up to 119 others; its snapshots are not.
    expect(reads).toBeGreaterThan(0);
    expect(reads / snapshots.length).toBeLessThan(100);
    expect(
      prisma.telegramPostPerformance.upsert.mock.calls[0][0],
    ).toMatchObject({ create: { views24h: 100, norm24h: 100, score24h: 1 } });
  });
});
