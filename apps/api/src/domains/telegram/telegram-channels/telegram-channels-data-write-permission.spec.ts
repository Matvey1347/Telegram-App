import { ForbiddenException } from '@nestjs/common';
import { TelegramChannelAdAnalysesController } from './telegram-channel-ad-analyses.controller';
import { TelegramChannelsController } from './telegram-channels.controller';

/** Channel routes that write data must not be reachable with view permissions only. */
const ROUTES = [
  ['syncNow', ['c1', {}], 'channels.editAny', 'syncNow'],
  ['syncNowStream', ['c1', {}, {}], 'channels.editAny', 'syncNow'],
  ['syncHistorical', ['c1', {}], 'channels.editAny', 'syncHistorical'],
  ['deepSync', ['c1', {}], 'channels.editAny', 'deepSync'],
  ['syncPostsMetrics', ['c1', {}], 'channels.editAny', 'syncPostsMetrics'],
  ['syncStats', ['c1', {}], 'channels.editAny', 'syncBroadcastStats'],
  [
    'createAudienceSnapshot',
    ['c1'],
    'channels.editAny',
    'createAudienceSnapshot',
  ],
  [
    'updatePostManualMetrics',
    ['c1', 'p1', {}],
    'posts.editAny',
    'updatePostManualMetrics',
  ],
  [
    'verifyManagedPostTelegramIds',
    ['c1'],
    'posts.editAny',
    'verifyManagedPostTelegramIds',
  ],
  [
    'verifyManagedPostTelegramId',
    ['c1', 'p1'],
    'posts.editAny',
    'verifyManagedPostTelegramId',
  ],
] as const;

describe('TelegramChannelsController channel data write authorization', () => {
  const setup = (allowed: boolean) => {
    const service = Object.fromEntries(
      ROUTES.map(([, , , method]) => [method, jest.fn().mockResolvedValue({})]),
    );
    const authorization = {
      require: jest.fn((_userId: string, permission: string) =>
        allowed
          ? Promise.resolve()
          : Promise.reject(new ForbiddenException(`Missing ${permission}`)),
      ),
    };
    const stream = {
      stream: jest.fn(
        (_res: unknown, opts: { action: (onProgress: unknown) => unknown }) =>
          Promise.resolve(opts.action(jest.fn())),
      ),
    };
    const controller = new TelegramChannelsController(
      service as never,
      stream as never,
      {} as never,
      authorization as never,
    ) as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
    return { controller, service, authorization };
  };

  it.each(ROUTES)(
    '%s requires its permission and writes nothing without it',
    async (route, args, permission, method) => {
      const { controller, service, authorization } = setup(false);
      await expect(
        controller[route]({ sub: 'user-1' }, ...args),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(authorization.require).toHaveBeenCalledWith('user-1', permission);
      expect(service[method]).not.toHaveBeenCalled();
    },
  );

  it.each(ROUTES)(
    '%s reaches the service when permitted',
    async (route, args, _permission, method) => {
      const { controller, service } = setup(true);
      await controller[route]({ sub: 'user-1' }, ...args);
      expect(service[method]).toHaveBeenCalled();
    },
  );

  it('creates an ad analysis only with advertising.create', async () => {
    const createAdAnalysis = jest.fn();
    const require = jest.fn().mockRejectedValueOnce(new ForbiddenException());
    const controller = new TelegramChannelAdAnalysesController(
      { createAdAnalysis } as never,
      { require } as never,
    );
    const create = () =>
      controller.createAdAnalysis({ sub: 'u1' } as never, 'c1', {} as never);
    await expect(create()).rejects.toBeInstanceOf(ForbiddenException);
    expect(require).toHaveBeenCalledWith('u1', 'advertising.create');
    expect(createAdAnalysis).not.toHaveBeenCalled();
    await create();
    expect(createAdAnalysis).toHaveBeenCalledWith('u1', 'c1', {});
  });
});
