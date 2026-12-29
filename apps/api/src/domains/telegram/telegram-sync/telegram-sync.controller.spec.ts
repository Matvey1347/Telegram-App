import { ForbiddenException, GoneException } from '@nestjs/common';
import { DailyAnalyticsSyncRunReadService } from './daily-analytics-sync-run-read.service';
import { TelegramSyncController } from './telegram-sync.controller';

describe('TelegramSyncController workspace sync', () => {
  const controller = (admission: object) =>
    new TelegramSyncController(
      {} as never,
      {} as never,
      {} as never,
      { require: jest.fn() } as never,
      admission as never,
    );

  it('hands the synchronization of every channel to a job', async () => {
    const selection = { syncIncludePublicInfo: true } as never;
    const admit = jest.fn().mockResolvedValue({ job: { id: 'job-1' } });
    await expect(
      controller({ admit }).admitWorkspaceSync(
        { sub: 'user-1' } as never,
        'key-1',
        { selection },
      ),
    ).resolves.toEqual({ job: { id: 'job-1' } });
    expect(admit).toHaveBeenCalledWith('user-1', selection, 'key-1');
  });

  it('tells a page opened before jobs to refresh', () => {
    expect(() => controller({}).retiredWorkspaceSync()).toThrow(GoneException);
  });
});

describe('TelegramSyncController without channels.editAny', () => {
  it.each(['admitWorkspaceSync', 'runDailyAnalytics'])(
    '%s starts nothing',
    async (route) => {
      const start = jest.fn();
      const require = jest.fn().mockRejectedValue(new ForbiddenException());
      const controller = new TelegramSyncController(
        { resolveWorkspaceIdForUser: jest.fn() } as never,
        {} as never,
        { runDailyAnalyticsSync: start } as never,
        { require } as never,
        { admit: start } as never,
      ) as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
      await expect(
        controller[route]({ sub: 'user-1' }, {}, {}),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(require).toHaveBeenCalledWith('user-1', 'channels.editAny');
      expect(start).not.toHaveBeenCalled();
    },
  );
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
