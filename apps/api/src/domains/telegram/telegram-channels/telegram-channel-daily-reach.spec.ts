import {
  averageDailyReach,
  computeChannelDailyReach,
  recalculateChannelDailyReach,
} from './telegram-channel-daily-reach';

const H = 3_600_000;
const snap = (postDate: Date, hours: number, views: number | null) => ({
  collectedAt: new Date(postDate.getTime() + hours * H),
  viewsCount: views,
});

describe('channel daily reach 24/48/72h', () => {
  const now = new Date('2026-12-18T12:00:00Z');
  const p1 = new Date('2026-12-10T08:00:00Z');
  const p2 = new Date('2026-12-10T20:00:00Z');

  it('sums views per UTC publication day and counts only posts with a snapshot at each age', () => {
    const rows = computeChannelDailyReach(
      [
        {
          postDate: p1,
          metricSnapshots: [snap(p1, 24, 100), snap(p1, 48, 150), snap(p1, 72, 170)],
        },
        {
          postDate: p2,
          metricSnapshots: [snap(p2, 24, 300), snap(p2, 72, null)],
        },
      ],
      now,
    );
    expect(rows).toEqual([
      {
        date: new Date('2026-12-10T00:00:00Z'),
        postsCount: 2,
        posts24h: 2,
        views24h: 400,
        posts48h: 1,
        views48h: 150,
        posts72h: 1,
        views72h: 170,
      },
    ]);
  });

  it('does not count a snapshot taken far from the target age', () => {
    const rows = computeChannelDailyReach(
      [{ postDate: p1, metricSnapshots: [snap(p1, 30, 999)] }],
      now,
    );
    expect(rows[0].posts24h).toBe(0);
    expect(rows[0].views24h).toBe(0);
  });

  it('averages per post over any period', () => {
    expect(
      averageDailyReach([
        { postsCount: 2, posts24h: 2, views24h: 400, posts48h: 1, views48h: 150, posts72h: 0, views72h: 0 },
        { postsCount: 1, posts24h: 1, views24h: 200, posts48h: 0, views48h: 0, posts72h: 0, views72h: 0 },
      ]),
    ).toEqual({ avg24h: 200, avg48h: 150, avg72h: null });
  });

  it('upserts one row per day for the channel', async () => {
    const upsert = jest.fn().mockResolvedValue({});
    const prisma = {
      telegramPost: {
        findMany: jest.fn().mockResolvedValue([
          { postDate: p1, metricSnapshots: [snap(p1, 24, 100)] },
        ]),
      },
      telegramChannelDailyReach: { upsert },
      $transaction: jest.fn((ops: unknown[]) => Promise.all(ops)),
    } as any;
    await recalculateChannelDailyReach(prisma, 'ch1', now);
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(upsert.mock.calls[0][0].where).toEqual({
      telegramChannelId_date: {
        telegramChannelId: 'ch1',
        date: new Date('2026-12-10T00:00:00Z'),
      },
    });
  });
});
