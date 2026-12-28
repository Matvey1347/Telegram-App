import { readVpPeriodViews } from './dashboard-vp-period-views';

describe('VP period views', () => {
  const from = new Date('2026-12-12T00:00:00Z');
  const to = new Date('2026-12-20T23:59:59.999Z');
  const delivery = (id: string, workspaceId: string, publishedAt: Date) => ({
    workspaceId,
    publishedAt,
    deletedAt: null as Date | null,
    telegramChannelId: 'publisher',
    managedPost: { telegramPost: { id } },
    folderPost: {
      folder: { participants: [{ telegramChannelId: 'postcard' }] },
    },
  });
  it('counts views at both boundaries, including new posts, and excludes another workspace', async () => {
    const deliveries = [
      delivery('old', 'w', new Date('2026-12-01')),
      delivery('new', 'w', from),
      delivery('foreign', 'other', from),
    ];
    const snapshots = [
      { telegramPostId: 'old', collectedAt: from, viewsCount: 100 },
      { telegramPostId: 'old', collectedAt: to, viewsCount: 180 },
      { telegramPostId: 'new', collectedAt: to, viewsCount: 50 },
      { telegramPostId: 'foreign', collectedAt: to, viewsCount: 999 },
    ];
    // prettier-ignore
    const prisma = {
      crossPromotionPlan: { findMany: jest.fn().mockResolvedValue([]) },
      mutualPromotionPostDelivery: {
        findMany: jest
          .fn()
          .mockImplementation(({ where }: { where: { workspaceId: string } }) =>
            Promise.resolve(
              deliveries.filter((row) => row.workspaceId === where.workspaceId),
            ),
          ),
      },
      telegramPostMetricSnapshot: {
        findMany: jest
          .fn()
          .mockImplementation(
            ({ where }: { where: { telegramPostId: { in: string[] } } }) =>
              Promise.resolve(
                snapshots.filter((row) =>
                  where.telegramPostId.in.includes(row.telegramPostId),
                ),
              ),
          ),
      },
    };
    const report = (now = new Date('2026-12-21')) =>
      readVpPeriodViews(prisma as never, 'w', ['postcard'], from, to, now);
    await expect(report()).resolves.toMatchObject({
      views: 130,
      estimated: false,
      reason: null,
    });
    snapshots.splice(0, 1);
    // One post has no opening snapshot: the sum is partial and says so.
    await expect(report()).resolves.toMatchObject({
      views: 50,
      reason: null,
      postsCounted: 1,
      postsTotal: 2,
    });
    // Boundary offsets and expected results are independent worked examples.
    // prettier-ignore
    const cases = [
      { hours: -1, count: 90, result: { views: 140, estimated: false, reason: null } },
      { hours: 1, count: 110, result: { views: 120, estimated: true, reason: 'snapshot_after_boundary', estimatedAgeHours: 1 } },
      { hours: -7, count: 90, result: { views: 140, estimated: true, reason: 'snapshot_before_boundary', estimatedAgeHours: 7 } },
      { hours: -7, count: 200, result: { views: null, reason: 'inconsistent_snapshots' } },
    ];
    for (const { hours, count, result } of cases) {
      snapshots.unshift({
        telegramPostId: 'old',
        collectedAt: new Date(+from + hours * 3_600_000),
        viewsCount: count,
      });
      await expect(report()).resolves.toMatchObject(result);
      snapshots.shift();
    }
    snapshots.unshift({
      telegramPostId: 'old',
      collectedAt: new Date(+from - 3_600_000),
      viewsCount: 90,
    });
    deliveries[0].deletedAt = to;
    snapshots[1] = {
      telegramPostId: 'old',
      collectedAt: new Date(+to + 1),
      viewsCount: 180,
    };
    await expect(report(new Date('2026-12-22'))).resolves.toMatchObject({
      views: 50,
      postsCounted: 1,
      postsTotal: 2,
    });
    snapshots.splice(0);
    // No post has data: no sum at all, never zero.
    await expect(report()).resolves.toMatchObject({
      views: null,
      reason: 'missing_snapshots',
      postsCounted: 0,
      postsTotal: 2,
    });
  });
});
