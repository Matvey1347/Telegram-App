import { TelegramWorkspaceSyncTasksService } from './telegram-workspace-sync-tasks.service';

describe('TelegramWorkspaceSyncTasksService automatic selections', () => {
  const prisma = {
    telegramChannel: { findMany: jest.fn() },
    telegramChannelAdminLink: { findFirst: jest.fn() },
  };
  const channels = {
    syncPostsMetricsForWorkspace: jest.fn(),
    syncBroadcastStatsForWorkspace: jest.fn(),
  };
  const logger = { info: jest.fn() };
  let service: TelegramWorkspaceSyncTasksService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new TelegramWorkspaceSyncTasksService(
      prisma as never,
      channels as never,
      channels as never,
      logger as never,
    );
    channels.syncPostsMetricsForWorkspace.mockResolvedValue({
      syncedPosts: 0,
      changedPosts: 0,
      snapshotsCreated: 0,
      affectedDays: 0,
    });
    channels.syncBroadcastStatsForWorkspace.mockResolvedValue({
      success: true,
    });
    prisma.telegramChannelAdminLink.findFirst.mockResolvedValue({
      telegramUserAccountIntegrationId: 'account-1',
    });
  });

  it('uses post-metrics and channel-stats flags independently', async () => {
    prisma.telegramChannel.findMany
      .mockResolvedValueOnce([
        {
          id: 'metrics',
          autoSyncEnabled: true,
          syncIncludePostMetrics: true,
          _count: { adSalePlacements: 0 },
          adminLinks: [{ telegramUserAccountIntegrationId: 'account-1' }],
        },
        {
          id: 'stats',
          autoSyncEnabled: true,
          syncIncludePostMetrics: false,
          _count: { adSalePlacements: 0 },
          adminLinks: [{ telegramUserAccountIntegrationId: 'account-2' }],
        },
      ])
      .mockResolvedValueOnce([
        {
          id: 'stats',
          autoSyncEnabled: true,
          syncIncludeChannelStats: true,
          adminLinks: [{ telegramUserAccountIntegrationId: 'account-2' }],
        },
      ]);

    await service.syncPostMetricsForWorkspace('workspace-1');
    await service.syncBroadcastStatsForWorkspace('workspace-1');

    expect(channels.syncPostsMetricsForWorkspace).toHaveBeenCalledWith(
      'workspace-1',
      'metrics',
      { postLimit: 100, captureAgeSnapshots: true, telegramUserAccountId: 'account-1' },
    );
    expect(channels.syncBroadcastStatsForWorkspace).toHaveBeenCalledWith(
      'workspace-1',
      'stats',
      'account-2',
    );
  });

  it('does not count unavailable or deferred statistics as synced', async () => {
    prisma.telegramChannel.findMany.mockResolvedValueOnce(
      Array.from({ length: 3 }, (_, index) => ({
        id: `channel-${index}`,
        autoSyncEnabled: true,
        syncIncludeChannelStats: true,
        adminLinks: [{ telegramUserAccountIntegrationId: 'account-1' }],
      })),
    );
    channels.syncBroadcastStatsForWorkspace
      .mockResolvedValueOnce({ success: true })
      .mockResolvedValueOnce({ success: false, sourceStatus: 'SKIPPED' })
      .mockResolvedValueOnce({ success: false, sourceStatus: 'FAILED' });
    await expect(
      service.syncBroadcastStatsForWorkspace('workspace-1'),
    ).resolves.toEqual({
      summary: 'Synced broadcast stats for 1/3 channels, 1 failed, 1 skipped.',
    });
  });

  it('does not invoke Telegram for auto-sync disabled channels', async () => {
    prisma.telegramChannel.findMany
      .mockResolvedValueOnce([
        {
          id: 'off',
          autoSyncEnabled: false,
          syncIncludePostMetrics: true,
          _count: { adSalePlacements: 1 },
        },
      ])
      .mockResolvedValueOnce([]);

    await service.syncPostMetricsForWorkspace('workspace-1');
    await service.syncBroadcastStatsForWorkspace('workspace-1');

    expect(channels.syncPostsMetricsForWorkspace).not.toHaveBeenCalled();
    expect(channels.syncBroadcastStatsForWorkspace).not.toHaveBeenCalled();
  });

  it('reports measured auto-sync and selection skips for 100 channels', async () => {
    prisma.telegramChannel.findMany.mockResolvedValueOnce([
      ...Array.from({ length: 20 }, (_, index) => ({
        id: `eligible-${index}`,
        autoSyncEnabled: true,
        syncIncludePostMetrics: true,
        _count: { adSalePlacements: 0 },
        adminLinks: [{ telegramUserAccountIntegrationId: `account-${index}` }],
      })),
      ...Array.from({ length: 80 }, (_, index) => ({
        id: `off-${index}`,
        autoSyncEnabled: false,
        syncIncludePostMetrics: true,
        _count: { adSalePlacements: 0 },
        adminLinks: [],
      })),
    ]);
    const result = await service.syncPostMetricsForWorkspace('workspace-1');
    expect(channels.syncPostsMetricsForWorkspace).toHaveBeenCalledTimes(20);
    expect(result.summary).toContain('auto-sync skipped 80');
  });

  it('syncs a published ad placement even when general post metrics are disabled', async () => {
    prisma.telegramChannel.findMany.mockResolvedValueOnce([
      {
        id: 'ad-placement-channel',
        autoSyncEnabled: true,
        syncIncludePostMetrics: false,
        _count: { adSalePlacements: 1 },
        adminLinks: [{ telegramUserAccountIntegrationId: 'account-1' }],
      },
      {
        id: 'ordinary-disabled-channel',
        autoSyncEnabled: true,
        syncIncludePostMetrics: false,
        _count: { adSalePlacements: 0 },
        adminLinks: [{ telegramUserAccountIntegrationId: 'account-2' }],
      },
    ]);

    const result = await service.syncPostMetricsForWorkspace('workspace-1');

    expect(channels.syncPostsMetricsForWorkspace).toHaveBeenCalledTimes(1);
    expect(channels.syncPostsMetricsForWorkspace).toHaveBeenCalledWith(
      'workspace-1',
      'ad-placement-channel',
      { postLimit: 100, captureAgeSnapshots: true, telegramUserAccountId: 'account-1' },
    );
    expect(result.summary).toContain('selection skipped 1');
  });
});
