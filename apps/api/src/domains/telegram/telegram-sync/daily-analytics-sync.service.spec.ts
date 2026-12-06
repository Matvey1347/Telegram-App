/* eslint-disable @typescript-eslint/no-unsafe-argument,
  @typescript-eslint/no-unsafe-assignment */
import { DailyAnalyticsSyncService } from './daily-analytics-sync.service';

function setup(channelCount: number) {
  const channels = Array.from({ length: channelCount }, (_, index) => ({
    id: `channel-${index}`,
    workspaceId: 'workspace-1',
    syncIncludePostMetrics: false,
    syncIncludeChannelStats: true,
    syncIncludeAudienceSnapshot: false,
    adminLinks: [{ telegramUserAccountIntegrationId: `integration-${index}` }],
  }));
  const completedRun = {
    id: 'run-1',
    status: 'success',
  };
  const prisma = {
    dailyAnalyticsSyncRun: {
      create: jest.fn().mockResolvedValue({ id: 'run-1' }),
      update: jest.fn().mockResolvedValue(completedRun),
    },
    workspace: { findMany: jest.fn().mockResolvedValue([]) },
    telegramChannel: { findMany: jest.fn().mockResolvedValue(channels) },
    telegramChannelAdminLink: { findFirst: jest.fn() },
    adCampaign: {
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn(),
    },
  };
  const postMetrics = { syncPostsMetricsForWorkspace: jest.fn() };
  const broadcastStats = {
    syncBroadcastStatsForWorkspace: jest
      .fn()
      .mockResolvedValue({ success: true }),
  };
  const channelAnalytics = { createAudienceSnapshot: jest.fn() };
  const campaignAnalytics = { recalculateCampaignAnalytics: jest.fn() };
  const applicationLogger = {
    info: jest.fn(),
    writeStructured: jest.fn(),
  };
  const service = new DailyAnalyticsSyncService(
    prisma as any,
    postMetrics as any,
    broadcastStats as any,
    channelAnalytics as any,
    campaignAnalytics as any,
    applicationLogger as any,
  );
  return {
    service,
    prisma,
    postMetrics,
    broadcastStats,
    channelAnalytics,
    completedRun,
  };
}

describe('DailyAnalyticsSyncService performance', () => {
  it('hydrates first admin links in the one channel query at 100 channels', async () => {
    const { service, prisma, broadcastStats } = setup(100);

    await service.runDailyAnalyticsSync({
      workspaceId: 'workspace-1',
      source: 'manual',
    });

    expect(prisma.telegramChannel.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.telegramChannel.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: 'workspace-1',
          adminLinks: {
            some: {
              telegramUserAccountIntegration: {
                isActive: true,
                status: 'connected',
              },
            },
          },
        }),
        select: expect.objectContaining({
          adminLinks: {
            where: {
              telegramUserAccountIntegration: {
                isActive: true,
                status: 'connected',
              },
            },
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { telegramUserAccountIntegrationId: true },
          },
        }),
      }),
    );
    expect(prisma.telegramChannelAdminLink.findFirst).not.toHaveBeenCalled();
    expect(broadcastStats.syncBroadcastStatsForWorkspace).toHaveBeenCalledTimes(
      100,
    );
  });

  it('keeps channel failure isolation with the batched admin-link read', async () => {
    const { service, prisma, broadcastStats, completedRun } = setup(2);
    broadcastStats.syncBroadcastStatsForWorkspace
      .mockRejectedValueOnce(new Error('Telegram unavailable'))
      .mockResolvedValueOnce({ success: true });
    prisma.dailyAnalyticsSyncRun.update.mockResolvedValue({
      ...completedRun,
      status: 'partial_failed',
    });

    await service.runDailyAnalyticsSync({
      workspaceId: 'workspace-1',
      source: 'manual',
    });

    expect(broadcastStats.syncBroadcastStatsForWorkspace).toHaveBeenCalledTimes(
      2,
    );
    expect(prisma.dailyAnalyticsSyncRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'partial_failed',
          channelsProcessed: 1,
          errorsCount: 1,
        }),
      }),
    );
  });

  it('records an unsuccessful stats observation without blocking selected audience capture', async () => {
    const { service, prisma, broadcastStats, channelAnalytics, completedRun } =
      setup(1);
    prisma.telegramChannel.findMany.mockResolvedValueOnce([
      {
        id: 'channel-1',
        workspaceId: 'workspace-1',
        syncIncludePostMetrics: false,
        syncIncludeChannelStats: true,
        syncIncludeAudienceSnapshot: true,
        adminLinks: [{ telegramUserAccountIntegrationId: 'integration-1' }],
      },
    ]);
    broadcastStats.syncBroadcastStatsForWorkspace.mockResolvedValueOnce({
      success: false,
      sourceStatus: 'FAILED',
    });
    prisma.dailyAnalyticsSyncRun.update.mockResolvedValue({
      ...completedRun,
      status: 'partial_failed',
    });
    await service.runDailyAnalyticsSync({
      workspaceId: 'workspace-1',
      source: 'manual',
    });
    expect(channelAnalytics.createAudienceSnapshot).toHaveBeenCalledWith(
      'channel-1',
      'manual_daily_sync',
    );
    expect(prisma.dailyAnalyticsSyncRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'partial_failed',
          errorsCount: 1,
          channelsProcessed: 0,
          snapshotsCreated: 1,
        }),
      }),
    );
  });

  it('uses the newest connected admin link for automatic post metrics', async () => {
    const { service, prisma, postMetrics } = setup(1);
    prisma.telegramChannel.findMany.mockResolvedValueOnce([
      {
        id: 'channel-1',
        workspaceId: 'workspace-1',
        syncIncludePostMetrics: true,
        syncIncludeChannelStats: false,
        syncIncludeAudienceSnapshot: false,
        adminLinks: [
          { telegramUserAccountIntegrationId: 'current-owner-account' },
        ],
      },
    ]);

    await service.runDailyAnalyticsSync({
      workspaceId: 'workspace-1',
      source: 'cron',
    });

    expect(postMetrics.syncPostsMetricsForWorkspace).toHaveBeenCalledWith(
      'workspace-1',
      'channel-1',
      {
        postLimit: 100,
        telegramUserAccountId: 'current-owner-account',
      },
    );
  });
});
