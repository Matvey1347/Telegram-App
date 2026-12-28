import { DashboardComparisonService } from './dashboard-comparison.service';

describe('theory evidence period report', () => {
  it('uses inclusive workspace days, primary currency, and preserves missing data', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-21T12:00:00Z'));
    const from = new Date('2026-12-11T23:00:00Z');
    const to = new Date('2026-12-20T22:59:59.999Z');
    const expense = (
      workspaceId: string,
      date: Date,
      amount: number,
      currency: string,
    ) => ({
      type: 'expense',
      mutualPromotionParticipantId: 'p',
      workspaceId,
      date,
      amount,
      currency,
      amountInPrimaryCurrency: amount,
    });
    const expenses = [
      expense('w', from, 10, 'USD'),
      expense('w', to, 20, 'UAH'),
      expense('other', from, 999, 'UAH'),
      expense('w', new Date(+to + 1), 999, 'UAH'),
    ];
    // Compact fixture: only data returned at the database and attribution boundaries.
    // prettier-ignore
    const prisma = {
      workspace: { findUniqueOrThrow: jest.fn().mockResolvedValue({ timezone: 'Europe/Warsaw', primaryCurrency: 'UAH' }) },
      telegramChannel: { findMany: jest.fn().mockResolvedValue([{ id: 'c', title: 'Улюблені листівки' }]) },
      telegramChannelAudienceSnapshot: { findFirst: jest.fn().mockResolvedValue(null) },
      telegramInviteLink: { findMany: jest.fn().mockResolvedValue([]) },
      crossPromotionPlan: { findMany: jest.fn().mockResolvedValue([]) },
      mutualPromotionPostDelivery: { findMany: jest.fn().mockResolvedValue([{ telegramChannelId: 'other', publishedAt: from, deletedAt: null, managedPost: { telegramPost: { id: 'post', viewsCount: 400 } }, folderPost: { folder: { participants: [{ telegramChannelId: 'c' }] } } }]) },
      telegramPostMetricSnapshot: { findMany: jest.fn().mockResolvedValue([{ telegramPostId: 'post', collectedAt: to, viewsCount: 400 }]) },
      mutualPromotionFolderParticipant: { findMany: jest.fn().mockResolvedValue([]) },
      transaction: { findMany: jest.fn().mockImplementation(({ where }: { where: { workspaceId: string; date: { gte: Date; lte: Date } } }) => Promise.resolve(expenses.filter((e) => e.workspaceId === where.workspaceId && e.date >= where.date.gte && e.date <= where.date.lte))) },
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    const auth = {
      require: jest.fn().mockResolvedValue({
        workspaceId: 'w',
        isOwner: true,
        featureIds: ['finance', 'channels', 'advertising'],
        permissionKeys: [],
      }),
    };
    const conversion = {
      prepareHistoricalRateSources: jest
        .fn()
        .mockResolvedValue(
          new Map([
            [
              from.toISOString(),
              { convertCurrency: () => Promise.resolve(400) },
            ],
          ]),
        ),
    };
    const traffic = {
      periodLinkActivities: jest.fn().mockResolvedValue([
        [
          {
            channelId: 'c',
            kind: 'MUTUAL_PROMOTION',
            activity: { requests: 8, joined: 7, departures: 2 },
          },
        ],
      ]),
    };
    const insights = {
      subscriberChangeForPeriod: jest.fn().mockResolvedValue([]),
    };
    const service = new DashboardComparisonService(
      prisma as never,
      auth as never,
      conversion as never,
      traffic as never,
      insights as never,
    );
    const report = await service.theoryEvidence('actor', {
      dateFrom: '2026-12-12',
      dateTo: '2026-12-20',
    });
    expect(report).toMatchObject({
      periodReport: {
        views: 400,
        viewsEstimated: false,
        viewsEstimateHours: null,
        leads: 8,
        left: 2,
        cost: 420,
        currency: 'UAH',
        costPerLead: 52.5,
        viewsReason: null,
        costPerView: 1.05,
        costPerThousandViews: 1050,
      },
    });
    const calls: unknown = prisma.transaction.findMany.mock.calls;
    expect(calls).toMatchObject([
      [
        {
          where: {
            workspaceId: 'w',
            date: { gte: from, lte: to },
            type: 'expense',
            deletedAt: null,
            mutualPromotionParticipant: {
              workspaceId: 'w',
              telegramChannelId: { in: ['c'] },
            },
          },
        },
      ],
    ]);
    prisma.telegramPostMetricSnapshot.findMany.mockResolvedValue([
      {
        telegramPostId: 'post',
        collectedAt: new Date(+to - 7 * 3_600_000),
        viewsCount: 400,
      },
    ]);
    const estimated = await service.theoryEvidence('actor', {
      dateFrom: '2026-12-12',
      dateTo: '2026-12-20',
    });
    expect(estimated).toMatchObject({
      periodReport: {
        views: 400,
        viewsEstimated: true,
        viewsReason: 'snapshot_before_boundary',
        viewsEstimateHours: 7,
      },
    });
    prisma.transaction.findMany.mockClear();
    prisma.mutualPromotionPostDelivery.findMany.mockResolvedValue([]);
    prisma.mutualPromotionFolderParticipant.findMany.mockResolvedValue([
      {
        telegramChannelId: 'c',
        folderId: 'folder', inviteLinkId: 'link', folder: { startsAt: from, posts: [] },
        inviteRequestedAtStart: 2,
        inviteRequestedAtEnd: 14,
      },
    ]);
    traffic.periodLinkActivities.mockResolvedValue([[]]);
    auth.require.mockResolvedValue({
      workspaceId: 'w',
      isOwner: true,
      featureIds: ['channels', 'advertising'],
      permissionKeys: [],
    });
    const missing = await service.theoryEvidence('actor', {
      dateFrom: '2026-11-01',
      dateTo: '2026-11-02',
    });
    expect(missing).toMatchObject({
      periodReport: {
        views: null,
        leads: null,
        left: null,
        cost: null,
        viewsReason: 'no_posts',
        leadsReason: 'no_observation',
        leftReason: 'no_observation',
        costReason: 'no_access',
      },
    });
    expect(prisma.transaction.findMany).not.toHaveBeenCalled();
    prisma.telegramChannel.findMany.mockResolvedValue([]);
    const withoutPostcards = await service.theoryEvidence('actor', {
      dateFrom: '2026-11-01', dateTo: '2026-11-02',
    });
    expect(withoutPostcards).not.toHaveProperty('periodReport.postcardResult');
    jest.useRealTimers();
  });
});
