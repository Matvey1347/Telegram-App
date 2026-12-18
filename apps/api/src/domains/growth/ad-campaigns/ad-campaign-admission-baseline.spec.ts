/* eslint-disable @typescript-eslint/no-unsafe-argument,
  @typescript-eslint/no-unsafe-assignment,
  @typescript-eslint/no-unsafe-call,
  @typescript-eslint/no-unsafe-member-access,
  @typescript-eslint/no-unsafe-return -- characterization test doubles */
import {
  AdCampaignAdmissionBaselineMethod,
  AdCampaignAdmissionDataQuality,
} from '@prisma/client';
import { AdCampaignAdmissionAnalyticsService } from './ad-campaign-admission-analytics.service';

const at = (value: string) => new Date(value);
const start = at('2026-02-10T00:00:00.000Z');
const cutoff = at('2026-02-09T00:00:00.000Z');

type Snap = { collectedAt: Date; viewsCount: unknown; reactionsCount: unknown };

function build(opts: {
  window?: number | null;
  posts: Array<{ id: string; telegramMessageId: string; postDate: Date }>;
  // per post: [pre-cutoff snapshot, earliest-observed snapshot]
  snaps?: Record<string, Array<Snap | null>>;
  allowEarliestObserved?: boolean;
}) {
  const snapshotFindFirst = jest.fn(
    (args: { where: { telegramPostId: string; collectedAt: object } }) => {
      const pair = opts.snaps?.[args.where.telegramPostId] ?? [null, null];
      const isFallback = 'gte' in args.where.collectedAt;
      return Promise.resolve(isFallback ? (pair[1] ?? null) : pair[0]);
    },
  );
  const prisma = {
    telegramChannel: {
      findFirst: jest
        .fn()
        .mockResolvedValue(
          opts.window === null
            ? null
            : { activeSubscribersWindow: opts.window },
        ),
    },
    telegramPost: { findMany: jest.fn().mockResolvedValue(opts.posts) },
    telegramPostMetricSnapshot: { findFirst: snapshotFindFirst },
  };
  const svc = new AdCampaignAdmissionAnalyticsService(prisma as any) as any;
  const run = () =>
    svc.buildBaseline({
      workspaceId: 'w1',
      telegramChannelId: 'c1',
      analysisStartedAt: start,
      baselineCutoff: cutoff,
      allowEarliestObserved: opts.allowEarliestObserved ?? false,
    });
  return { run, prisma, snapshotFindFirst };
}

const post = (id: string, day: number) => ({
  id,
  telegramMessageId: `m-${id}`,
  postDate: at(`2026-02-0${day}T00:00:00.000Z`),
});
const snap = (iso: string, views: unknown, reactions: unknown): Snap => ({
  collectedAt: at(iso),
  viewsCount: views,
  reactionsCount: reactions,
});

describe('admission baseline characterization', () => {
  it('returns UNAVAILABLE without eligible posts and runs 2 queries', async () => {
    const t = build({ posts: [] });
    const result = await t.run();
    expect(result).toEqual({
      baselineSnapshotAt: null,
      baselineMethod: AdCampaignAdmissionBaselineMethod.UNAVAILABLE,
      trackedPosts: [],
      originalTrackedPostsCount: 0,
      baselineAvgViews: null,
      baselineAvgReactions: null,
      dataQuality: AdCampaignAdmissionDataQuality.INSUFFICIENT,
      dataQualityReason: 'no_eligible_posts',
    });
    expect(t.prisma.telegramChannel.findFirst).toHaveBeenCalledTimes(1);
    expect(t.prisma.telegramPost.findMany).toHaveBeenCalledTimes(1);
    expect(t.snapshotFindFirst).not.toHaveBeenCalled();
  });

  it('clamps take by channel window (default 5, min 1, max 50)', async () => {
    for (const [window, expected] of [
      [null, 5],
      [0, 5],
      [-3, 1],
      [500, 50],
      [7, 7],
    ] as const) {
      const t = build({ posts: [], window });
      await t.run();
      expect(t.prisma.telegramPost.findMany.mock.calls[0][0].take).toBe(
        expected,
      );
    }
  });

  it('reports missing metrics when no post has a snapshot', async () => {
    const t = build({ posts: [post('a', 1), post('b', 2)] });
    const result = await t.run();
    expect(result.dataQualityReason).toBe('missing_pre_admission_post_metrics');
    expect(result.dataQuality).toBe(
      AdCampaignAdmissionDataQuality.INSUFFICIENT,
    );
    expect(result.originalTrackedPostsCount).toBe(2);
    expect(result.trackedPosts).toHaveLength(2);
    expect(result.trackedPosts[0]).toMatchObject({
      telegramPostId: 'a',
      baselineSnapshotAt: null,
      baselineViews: null,
    });
    expect(t.snapshotFindFirst).toHaveBeenCalledTimes(2);
  });

  it('GOOD pre-admission baseline averages views/reactions, latest snapshot', async () => {
    const t = build({
      posts: [post('a', 1), post('b', 2)],
      snaps: {
        a: [snap('2026-02-05T00:00:00.000Z', 100, 10)],
        b: [snap('2026-02-08T00:00:00.000Z', '200', null)],
      },
    });
    const result = await t.run();
    expect(result.baselineMethod).toBe(
      AdCampaignAdmissionBaselineMethod.PRE_ADMISSION,
    );
    expect(result.dataQuality).toBe(AdCampaignAdmissionDataQuality.GOOD);
    expect(result.dataQualityReason).toBeNull();
    expect(result.baselineAvgViews).toBe(150);
    expect(result.baselineAvgReactions).toBe(10);
    expect(result.baselineSnapshotAt).toEqual(at('2026-02-08T00:00:00.000Z'));
    expect(t.snapshotFindFirst).toHaveBeenCalledTimes(2);
  });

  it('PARTIAL when only some posts have snapshots', async () => {
    const t = build({
      posts: [post('a', 1), post('b', 2)],
      snaps: { a: [snap('2026-02-05T00:00:00.000Z', 40, 4)] },
    });
    const result = await t.run();
    expect(result.dataQuality).toBe(AdCampaignAdmissionDataQuality.PARTIAL);
    expect(result.dataQualityReason).toBe('partial_tracked_post_set');
    expect(result.trackedPosts).toHaveLength(1);
    expect(result.originalTrackedPostsCount).toBe(2);
  });

  it('falls back to earliest observed only when allowed (window boundary)', async () => {
    const earliest = snap('2026-02-10T00:00:00.000Z', 30, 3);
    const posts = [post('a', 1)];
    const denied = build({ posts, snaps: { a: [null, earliest] } });
    expect((await denied.run()).dataQualityReason).toBe(
      'missing_pre_admission_post_metrics',
    );
    expect(denied.snapshotFindFirst).toHaveBeenCalledTimes(1);

    const allowed = build({
      posts,
      snaps: { a: [null, earliest] },
      allowEarliestObserved: true,
    });
    const result = await allowed.run();
    expect(result.baselineMethod).toBe(
      AdCampaignAdmissionBaselineMethod.EARLIEST_OBSERVED,
    );
    expect(result.dataQuality).toBe(AdCampaignAdmissionDataQuality.PARTIAL);
    expect(result.dataQualityReason).toBe('using_earliest_observed_metrics');
    expect(result.baselineAvgViews).toBe(30);
    expect(allowed.snapshotFindFirst).toHaveBeenCalledTimes(2);
    const where = allowed.snapshotFindFirst.mock.calls.map(
      (c) => c[0].where.collectedAt,
    );
    expect(where).toEqual([{ lte: cutoff }, { gte: start }]);
  });

  it('non-finite metrics are ignored in averages', async () => {
    const t = build({
      posts: [post('a', 1)],
      snaps: { a: [snap('2026-02-05T00:00:00.000Z', 'abc', undefined)] },
    });
    const result = await t.run();
    expect(result.baselineAvgViews).toBeNull();
    expect(result.baselineAvgReactions).toBeNull();
    expect(result.dataQuality).toBe(AdCampaignAdmissionDataQuality.GOOD);
  });
});

describe('computeAdmissionBaseline (pure)', () => {
  it('same loaded snapshot gives same result and does not mutate input', () => {
    const { computeAdmissionBaseline } = jest.requireActual(
      './ad-campaign-admission-baseline',
    );
    const posts = [post('a', 1)];
    const loaded = [
      {
        post: posts[0],
        snapshot: snap('2026-02-05T00:00:00.000Z', 10, 1),
        usedEarliestObserved: false,
      },
    ];
    const first = computeAdmissionBaseline(posts, loaded);
    expect(computeAdmissionBaseline(posts, loaded)).toEqual(first);
    expect(first.baselineAvgViews).toBe(10);
  });
});
