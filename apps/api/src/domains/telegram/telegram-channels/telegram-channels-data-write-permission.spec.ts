import { ForbiddenException } from '@nestjs/common';
import { TelegramChannelsController } from './telegram-channels.controller';

/** Channel routes that write data must not be reachable with view permissions only. */
const ROUTES = [
  ['createAdAnalysis', ['c1', {}], 'advertising.create', 'createAdAnalysis'],
  [
    'updateAdAnalysis',
    ['c1', 'a1', {}],
    'advertising.editAny',
    'updateAdAnalysis',
  ],
  [
    'deleteAdAnalysis',
    ['c1', 'a1'],
    'advertising.deleteAny',
    'deleteAdAnalysis',
  ],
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
});
