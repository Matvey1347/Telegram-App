import { ForbiddenException } from '@nestjs/common';
import { DailyAnalyticsSyncRunReadService } from './daily-analytics-sync-run-read.service';
import { TelegramSyncController } from './telegram-sync.controller';

describe('TelegramSyncController workspace sync', () => {
  it('runs a manual workspace sync for the authenticated member', async () => {
    const workspaceService = {
      resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
    };
    const fullSync = {
      syncWorkspace: jest.fn().mockResolvedValue({ total: 2 }),
    };
    const controller = new TelegramSyncController(
      workspaceService as never,
      {} as never,
      {} as never,
      fullSync as never,
      {} as never,
      { require: jest.fn() } as never,
      {} as never,
    );
    const selection = {
      syncIncludePublicInfo: true,
      syncIncludeInviteLinks: false,
      syncIncludeHistoricalPosts: false,
      syncIncludePostMetrics: false,
      syncIncludeOlderPosts: false,
      syncIncludeChannelStats: false,
      syncIncludeManagedPosts: false,
      syncIncludeAudienceSnapshot: false,
    };

    await controller.runWorkspaceSync({ sub: 'user-1' } as never, {
      selection,
    });

    expect(fullSync.syncWorkspace).toHaveBeenCalledWith({
      workspaceId: 'workspace-1',
      actor: { type: 'MANUAL', userId: 'user-1' },
      selection,
    });
  });
});

describe('TelegramSyncController without channels.editAny', () => {
  it.each([
    'runWorkspaceSync',
    'streamWorkspaceSync',
    'admitWorkspaceSync',
    'runDailyAnalytics',
  ])('%s starts nothing', async (route) => {
    const start = jest.fn();
    const require = jest.fn().mockRejectedValue(new ForbiddenException());
    const controller = new TelegramSyncController(
      { resolveWorkspaceIdForUser: jest.fn() } as never,
      {} as never,
      { runDailyAnalyticsSync: start } as never,
      { syncWorkspace: start } as never,
      { stream: start } as never,
      { require } as never,
      { admit: start } as never,
    ) as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
    await expect(
      controller[route]({ sub: 'user-1' }, {}, {}),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(require).toHaveBeenCalledWith('user-1', 'channels.editAny');
    expect(start).not.toHaveBeenCalled();
  });
});

describe('TelegramSyncController daily analytics diagnostics', () => {
  it('loads diagnostics for the authenticated workspace in newest-first order', async () => {
    const history = [{ id: 'run-1' }];
    const runs = {
      findFirst: jest.fn().mockResolvedValue(history[0]),
      findMany: jest.fn().mockResolvedValue(history),
    };
    const workspaceService = {
      resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
    };
    const controller = new TelegramSyncController(
      workspaceService as never,
      new DailyAnalyticsSyncRunReadService({
        dailyAnalyticsSyncRun: runs,
      } as never),
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const user = { sub: 'user-1' } as never;

    await expect(controller.lastRun(user)).resolves.toEqual(history[0]);
    await expect(controller.runs(user, '500')).resolves.toEqual(history);
    expect(workspaceService.resolveWorkspaceIdForUser).toHaveBeenCalledWith(
      'user-1',
    );
    expect(runs.findFirst).toHaveBeenCalledWith({
      where: { workspaceId: 'workspace-1' },
      orderBy: { startedAt: 'desc' },
    });
    expect(runs.findMany).toHaveBeenCalledWith({
      where: { workspaceId: 'workspace-1' },
      orderBy: { startedAt: 'desc' },
      take: 100,
    });
  });

  it.each([
    ['invalid', 20],
    ['Infinity', 20],
    ['18.75', 18],
    ['-3', 1],
  ])(
    'normalizes diagnostic limit %s before calling Prisma',
    async (limit, take) => {
      const findMany = jest.fn().mockResolvedValue([]);
      const service = new DailyAnalyticsSyncRunReadService({
        dailyAnalyticsSyncRun: { findMany },
      } as never);
      await expect(service.runs('workspace-1', limit)).resolves.toEqual([]);
      expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ take }));
    },
  );
});
