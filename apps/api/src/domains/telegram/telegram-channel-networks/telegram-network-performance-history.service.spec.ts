import { TelegramNetworkPerformanceHistoryService } from './telegram-network-performance-history.service';

const NOW = new Date('2026-12-10T12:00:00.000Z');
const DAY = new Date('2026-12-09T00:00:00.000Z');

function buildService(postRows: unknown[], audienceRows: unknown[] = []) {
  const queryRaw = jest
    .fn()
    .mockResolvedValueOnce(audienceRows)
    .mockResolvedValueOnce(postRows);
  const prisma = {
    workspace: {
      findUnique: jest.fn().mockResolvedValue({ primaryCurrency: 'USD' }),
    },
    $queryRaw: queryRaw,
  };
  return new TelegramNetworkPerformanceHistoryService(prisma as never);
}

describe('TelegramNetworkPerformanceHistoryService', () => {
  it('sums the per-channel average 24h views for the network', async () => {
    const service = buildService([
      {
        date: DAY,
        telegramChannelId: 'a',
        averageViews: 1000,
        averageReactions: 10,
        postsPublished: 2,
      },
      {
        date: DAY,
        telegramChannelId: 'b',
        averageViews: 1500,
        averageReactions: 5,
        postsPublished: 1,
      },
      {
        date: DAY,
        telegramChannelId: 'c',
        averageViews: 500.5,
        averageReactions: null,
        postsPublished: 3,
      },
    ]);

    const history = await service.history('ws', ['a', 'b', 'c'], '7d', NOW);
    const point = history.points.find((item) =>
      item.date.startsWith('2026-12-09'),
    );

    expect(point?.averageViews).toBe(3000.5);
    expect(point?.averageReactions).toBe(15);
    expect(point?.postsPublished).toBe(6);
  });

  it('keeps a single channel and empty days unchanged', async () => {
    const service = buildService([
      {
        date: DAY,
        telegramChannelId: 'a',
        averageViews: 1234.56,
        averageReactions: null,
        postsPublished: 1,
      },
    ]);

    const history = await service.history('ws', ['a'], '7d', NOW);
    const withPosts = history.points.find(
      (item) => item.postsPublished != null,
    );
    const empty = history.points.find((item) => item.postsPublished == null);

    expect(withPosts?.averageViews).toBe(1234.6);
    expect(withPosts?.averageReactions).toBeNull();
    expect(empty?.averageViews).toBeNull();
  });

  it('keeps channels that did not post that day at their last average', async () => {
    const day1 = new Date('2026-12-08T00:00:00.000Z');
    const service = buildService([
      {
        date: day1,
        telegramChannelId: 'a',
        averageViews: 1000,
        averageReactions: null,
        postsPublished: 1,
      },
      {
        date: day1,
        telegramChannelId: 'b',
        averageViews: 2000,
        averageReactions: null,
        postsPublished: 1,
      },
      {
        date: DAY,
        telegramChannelId: 'a',
        averageViews: 1200,
        averageReactions: null,
        postsPublished: 1,
      },
    ]);

    const history = await service.history('ws', ['a', 'b'], '7d', NOW);
    const byDay = (day: string) =>
      history.points.find((item) => item.date.startsWith(day));

    expect(byDay('2026-12-08')?.averageViews).toBe(3000);
    expect(byDay('2026-12-09')?.averageViews).toBe(3200);
  });
});
