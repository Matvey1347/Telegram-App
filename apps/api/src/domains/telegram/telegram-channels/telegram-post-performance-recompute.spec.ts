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
        upsert: jest.fn(({ where }) => where.telegramPostId),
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
});
