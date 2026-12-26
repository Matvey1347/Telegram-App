import { readVpPeriodViews } from './dashboard-vp-period-views';

describe('VP period views from cross-promotion plans', () => {
  const from = new Date('2026-12-12T00:00:00Z');
  const to = new Date('2026-12-20T23:59:59.999Z');
  const now = new Date('2026-12-21');
  const plan = (target: string, placements: Array<[string, string]>) => ({
    targets: [{ telegramChannelId: target }],
    placementPostIds: placements.map(([managedPostId, telegramChannelId]) => ({
      managedPostId,
      telegramChannelId,
    })),
  });
  const managed = (id: string, publishedAt: Date, tp: string | null) => ({
    id,
    publishedAt,
    telegramPost: tp ? { id: tp } : null,
  });
  const build = (
    plans: unknown[],
    posts: ReturnType<typeof managed>[],
    snapshots: Array<{
      telegramPostId: string;
      collectedAt: Date;
      viewsCount: number;
    }>,
    deliveries: unknown[] = [],
  ) => {
    const asked: string[][] = [];
    const prisma = {
      crossPromotionPlan: { findMany: jest.fn().mockResolvedValue(plans) },
      telegramManagedPost: {
        findMany: jest.fn(({ where }: { where: { id: { in: string[] } } }) => {
          asked.push(where.id.in);
          return Promise.resolve(
            posts.filter(
              (p) => where.id.in.includes(p.id) && p.publishedAt <= to,
            ),
          );
        }),
      },
      mutualPromotionPostDelivery: {
        findMany: jest.fn().mockResolvedValue(deliveries),
      },
      telegramPostMetricSnapshot: {
        findMany: jest.fn(
          ({ where }: { where: { telegramPostId: { in: string[] } } }) =>
            Promise.resolve(
              snapshots.filter((s) =>
                where.telegramPostId.in.includes(s.telegramPostId),
              ),
            ),
        ),
      },
    };
    return {
      asked,
      run: () =>
        readVpPeriodViews(prisma as never, 'w', ['postcard'], from, to, now),
    };
  };
  const at = (day: number) => new Date(Date.UTC(2026, 11, day));

  it('counts posts published in the other channel on both sides of a mutual plan and only those', async () => {
    const t = build(
      [
        plan('postcard', [
          ['mp-other', 'partner'],
          ['mp-other', 'partner'], // listed twice: counted once
          ['mp-self', 'postcard'], // own-channel post: not VP
        ]),
        plan('someone-else', [['mp-foreign', 'postcard']]), // advertises another channel
      ],
      [
        managed('mp-other', at(13), 'tp-other'),
        managed('mp-self', at(13), 'tp-self'),
        managed('mp-foreign', at(13), 'tp-foreign'),
      ],
      [{ telegramPostId: 'tp-other', collectedAt: to, viewsCount: 70 }],
    );
    await expect(t.run()).resolves.toMatchObject({ views: 70, reason: null });
    expect(t.asked[0]).toEqual(['mp-other']);
  });

  it('counts a post known to both an old folder and a plan once', async () => {
    const t = build(
      [plan('postcard', [['mp', 'partner']])],
      [managed('mp', at(13), 'tp')],
      [{ telegramPostId: 'tp', collectedAt: to, viewsCount: 70 }],
      [
        {
          publishedAt: at(13),
          deletedAt: null,
          telegramChannelId: 'partner',
          managedPost: { telegramPost: { id: 'tp' } },
          folderPost: {
            folder: { participants: [{ telegramChannelId: 'postcard' }] },
          },
        },
      ],
    );
    await expect(t.run()).resolves.toMatchObject({ views: 70 });
  });

  it('ignores a post published after the window and keeps no_posts when nothing is left', async () => {
    const t = build(
      [plan('postcard', [['late', 'partner']])],
      [managed('late', new Date('2026-12-22'), 'tp-late')],
      [],
    );
    await expect(t.run()).resolves.toMatchObject({
      views: null,
      reason: 'no_posts',
    });
  });

  it('says there is no data, not zero, for a post without a views snapshot', async () => {
    const t = build(
      [plan('postcard', [['mp', 'partner']])],
      [managed('mp', at(13), 'tp')],
      [],
    );
    await expect(t.run()).resolves.toMatchObject({
      views: null,
      reason: 'missing_snapshots',
    });
  });

  it('says the post is unavailable when a published plan post has no Telegram post', async () => {
    const t = build(
      [plan('postcard', [['mp', 'partner']])],
      [managed('mp', at(13), null)],
      [],
    );
    await expect(t.run()).resolves.toMatchObject({ reason: 'missing_post' });
  });
});
