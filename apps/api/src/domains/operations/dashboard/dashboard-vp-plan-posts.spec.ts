import {
  readVpPeriodViews,
  readVpViewsByChannel,
} from './dashboard-vp-period-views';

describe('VP period views from cross-promotion plans', () => {
  const from = new Date('2026-12-12T00:00:00Z');
  const to = new Date('2026-12-20T23:59:59.999Z');
  const now = new Date('2026-12-21');
  const at = (day: number) => new Date(Date.UTC(2026, 11, day));
  const plan = (
    target: string,
    placements: Array<[string, string]>,
    status = 'COMPLETED',
    scheduledAt = at(10),
  ) => ({
    status,
    scheduledAt,
    targets: [{ telegramChannelId: target }],
    placementPostIds: placements.map(([managedPostId, telegramChannelId]) => ({
      managedPostId,
      telegramChannelId,
    })),
  });
  const managed = (
    id: string,
    publishedAt: Date,
    tp: string | null,
    deleteAt: Date | null = null,
    telegramRemoteStatus = 'PUBLISHED',
  ) => ({
    id,
    publishedAt,
    deleteAt,
    telegramRemoteStatus,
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
      crossPromotionPlan: {
        // Applies the statuses and the date the real query asks for.
        findMany: jest.fn(
          ({
            where,
          }: {
            where: { status: { in: string[] }; scheduledAt: { lte: Date } };
          }) =>
            Promise.resolve(
              (plans as Array<ReturnType<typeof plan>>).filter(
                (p) =>
                  where.status.in.includes(p.status) &&
                  p.scheduledAt <= where.scheduledAt.lte,
              ),
            ),
        ),
      },
      telegramManagedPost: {
        findMany: jest.fn(({ where }: { where: { id: { in: string[] } } }) => {
          asked.push(where.id.in);
          return Promise.resolve(
            posts.filter(
              (p) =>
                where.id.in.includes(p.id) &&
                p.publishedAt <= to &&
                // alive: not actually removed (AUTO_DELETED) before the period
                (p.telegramRemoteStatus !== 'AUTO_DELETED' ||
                  p.deleteAt === null ||
                  p.deleteAt >= from),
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
      runBoth: async (channels: string[]) => {
        const args = [prisma as never, 'w', channels, from, to, now] as const;
        return {
          total: await readVpPeriodViews(...args),
          byChannel: await readVpViewsByChannel(...args),
        };
      },
    };
  };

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

  it('keeps a post of a plan whose tracking already ended while the post stayed in Telegram', async () => {
    const ended = {
      ...plan('postcard', [['mp-old', 'partner']]),
      trackingEndsAt: at(11),
    };
    const t = build(
      [ended],
      [managed('mp-old', at(10), 'tp-old')],
      [
        { telegramPostId: 'tp-old', collectedAt: from, viewsCount: 10 },
        { telegramPostId: 'tp-old', collectedAt: to, viewsCount: 40 },
      ],
    );
    await expect(t.run()).resolves.toMatchObject({ views: 30, reason: null });
  });

  it('closes a post that was removed during the period at its removal date and drops one removed before it', async () => {
    const t = build(
      [
        plan('postcard', [
          ['gone', 'partner'],
          ['earlier', 'partner'],
        ]),
      ],
      [
        managed('gone', at(13), 'tp-gone', at(15), 'AUTO_DELETED'),
        managed('earlier', at(1), 'tp-earlier', at(5), 'AUTO_DELETED'),
      ],
      [{ telegramPostId: 'tp-gone', collectedAt: at(15), viewsCount: 25 }],
    );
    await expect(t.run()).resolves.toMatchObject({ views: 25, reason: null });
    expect(t.asked[0]).toEqual(['gone', 'earlier']);
  });

  it('counts a post of a plan that is still SCHEDULED and ignores draft and cancelled plans', async () => {
    const t = build(
      [
        plan('postcard', [['m-sched', 'partner']], 'SCHEDULED'),
        plan('postcard', [['m-draft', 'partner']], 'DRAFT'),
        plan('postcard', [['m-cancel', 'partner']], 'CANCELLED'),
      ],
      [
        managed('m-sched', at(13), 'tp-sched'),
        managed('m-draft', at(13), 'tp-draft'),
        managed('m-cancel', at(13), 'tp-cancel'),
      ],
      [
        { telegramPostId: 'tp-sched', collectedAt: to, viewsCount: 12 },
        { telegramPostId: 'tp-draft', collectedAt: to, viewsCount: 100 },
        { telegramPostId: 'tp-cancel', collectedAt: to, viewsCount: 100 },
      ],
    );
    await expect(t.run()).resolves.toMatchObject({ views: 12, postsTotal: 1 });
    expect(t.asked[0]).toEqual(['m-sched']);
  });

  it('keeps counting a post whose planned deletion failed and was retried', async () => {
    // deleteAt passed before the period, but Telegram still has the post.
    const t = build(
      [plan('postcard', [['m-stuck', 'partner']])],
      [managed('m-stuck', at(1), 'tp-stuck', at(5), 'PUBLISHED')],
      [
        { telegramPostId: 'tp-stuck', collectedAt: from, viewsCount: 10 },
        { telegramPostId: 'tp-stuck', collectedAt: to, viewsCount: 90 },
      ],
    );
    await expect(t.run()).resolves.toMatchObject({
      views: 80,
      postsCounted: 1,
    });
  });

  it('keeps a post removed at an unknown time and counts it as a post without data', async () => {
    const t = build(
      [
        plan('postcard', [
          ['m-a', 'partner'],
          ['m-b', 'partner'],
        ]),
      ],
      [
        managed('m-a', at(10), 'tp-a', null, 'AUTO_DELETED'),
        managed('m-b', at(13), 'tp-b'),
      ],
      [{ telegramPostId: 'tp-b', collectedAt: to, viewsCount: 30 }],
    );
    await expect(t.run()).resolves.toMatchObject({
      views: 30,
      postsCounted: 1,
      postsTotal: 2,
    });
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

  const three = (withData: string[]) => {
    const ids = ['a', 'b', 'c'];
    return build(
      [
        plan(
          'postcard',
          ids.map((id) => [`m-${id}`, 'partner']),
        ),
      ],
      ids.map((id) => managed(`m-${id}`, at(13), `tp-${id}`)),
      withData.map((id) => ({
        telegramPostId: `tp-${id}`,
        collectedAt: to,
        viewsCount: 10,
      })),
    );
  };

  it('sums the posts that have data and says how many of all, not a full sum', async () => {
    await expect(three(['a', 'b']).run()).resolves.toMatchObject({
      views: 20,
      postsCounted: 2,
      postsTotal: 3,
    });
  });

  it('is complete only when every post has data and has no sum when none has', async () => {
    await expect(three(['a', 'b', 'c']).run()).resolves.toMatchObject({
      views: 30,
      postsCounted: 3,
      postsTotal: 3,
    });
    await expect(three([]).run()).resolves.toMatchObject({
      views: null,
      reason: 'missing_snapshots',
      postsCounted: 0,
      postsTotal: 3,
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

  it('sums the post with views and counts one without a Telegram post only in the total', async () => {
    const t = build(
      [
        plan('postcard', [
          ['ok', 'partner'],
          ['gone', 'partner'],
        ]),
      ],
      [managed('ok', at(13), 'tp-ok'), managed('gone', at(14), null)],
      [{ telegramPostId: 'tp-ok', collectedAt: to, viewsCount: 70 }],
    );
    await expect(t.run()).resolves.toMatchObject({
      views: 70,
      postsCounted: 1,
      postsTotal: 2,
    });
  });

  it('counts a plan post without a Telegram post in the total only', async () => {
    const t = build(
      [plan('postcard', [['mp', 'partner']])],
      [managed('mp', at(13), null)],
      [],
    );
    await expect(t.run()).resolves.toMatchObject({
      views: null,
      reason: 'missing_snapshots',
      postsCounted: 0,
      postsTotal: 1,
    });
  });

  it('gives channels the same views as the total of the period on the same posts', async () => {
    const t = build(
      [
        // Every post advertises one channel, so the channels add up to the total.
        plan('a', [
          ['a1', 'partner'],
          ['a2', 'partner'],
          ['own', 'a'],
        ]),
        plan('b', [
          ['b1', 'partner'],
          ['gone', 'partner'],
        ]),
      ],
      [
        managed('a1', at(13), 'tp-a1'),
        managed('a2', at(10), 'tp-a2'),
        managed('own', at(13), 'tp-own'),
        managed('b1', at(15), 'tp-b1'),
        managed('gone', at(15), null),
      ],
      [
        { telegramPostId: 'tp-a1', collectedAt: to, viewsCount: 100 },
        // Published before the period: only the views gained inside it count.
        { telegramPostId: 'tp-a2', collectedAt: from, viewsCount: 40 },
        { telegramPostId: 'tp-a2', collectedAt: to, viewsCount: 65 },
        { telegramPostId: 'tp-own', collectedAt: to, viewsCount: 999 },
        { telegramPostId: 'tp-b1', collectedAt: to, viewsCount: 7 },
      ],
    );
    const { total, byChannel } = await t.runBoth(['a', 'b']);
    expect(byChannel.get('a')).toMatchObject({
      views: 125,
      postsCounted: 2,
      postsTotal: 2,
    });
    expect(byChannel.get('b')).toMatchObject({
      views: 7,
      postsCounted: 1,
      postsTotal: 2,
    });
    expect(total).toMatchObject({
      views: 132,
      postsCounted: 3,
      postsTotal: 4,
    });
  });
});
