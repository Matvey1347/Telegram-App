import { ForbiddenException } from '@nestjs/common';
import { WORKSPACE_ROLE_PRESETS } from '@telegram-system/shared';
import { ChannelAvatarEmojiController } from './channel-avatar-emoji.controller';
import { TelegramChannelAdAnalysesController } from './telegram-channel-ad-analyses.controller';
import { TelegramChannelInviteLinkRegistrationController } from './telegram-channel-invite-link-registration.controller';
import { TelegramChannelSyncJobsController } from './telegram-channel-sync-jobs.controller';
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

  it('hands a sync to a job only with channels.editAny', async () => {
    const admission = { admit: jest.fn(), outcome: jest.fn() };
    const require = jest.fn().mockRejectedValue(new ForbiddenException());
    const controller = new TelegramChannelSyncJobsController(
      { require } as never,
      admission as never,
    );
    const user = { sub: 'u1' } as never;
    const dto = { postLimit: 75 };
    const routes = [
      () => controller.admit(user, 'c1', dto, 'key-1'),
      () => controller.outcome(user, 'c1', 'job-1'),
    ];
    for (const route of routes) {
      await expect(route()).rejects.toBeInstanceOf(ForbiddenException);
      expect(require).toHaveBeenLastCalledWith('u1', 'channels.editAny');
    }
    expect(admission.admit).not.toHaveBeenCalled();
    expect(admission.outcome).not.toHaveBeenCalled();

    require.mockResolvedValue(undefined);
    for (const route of routes) await route();
    expect(admission.admit).toHaveBeenCalledWith('u1', 'c1', dto, 'key-1');
    expect(admission.outcome).toHaveBeenCalledWith('u1', 'c1', 'job-1');
  });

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

  it('lets a seller look up exact posts but not collect the whole channel', async () => {
    const seller = WORKSPACE_ROLE_PRESETS.find(({ id }) => id === 'seller')!;
    const syncPostsMetrics = jest.fn();
    const can = (_userId: string, key: string) =>
      Promise.resolve(seller.permissionKeys.includes(key));
    const controller = new TelegramChannelsController(
      { syncPostsMetrics } as never,
      {} as never,
      {} as never,
      {
        can,
        require: async (userId: string, key: string) => {
          if (!(await can(userId, key))) throw new ForbiddenException();
        },
      } as never,
    );
    const user = { sub: 'seller' } as never;
    await controller.syncPostsMetrics(user, 'c1', { messageIds: ['7'] });
    expect(syncPostsMetrics).toHaveBeenCalledTimes(1);
    for (const dto of [
      {},
      { messageIds: [] },
      { messageIds: ['7'], postLimit: 50 },
    ])
      await expect(
        controller.syncPostsMetrics(user, 'c1', dto),
      ).rejects.toBeInstanceOf(ForbiddenException);
    expect(syncPostsMetrics).toHaveBeenCalledTimes(1);
  });

  it('keeps channel settings writes behind channels.editAny', async () => {
    const write = jest.fn();
    const require = jest.fn().mockRejectedValue(new ForbiddenException());
    const user = { sub: 'u1' } as never;
    const emoji = new ChannelAvatarEmojiController(
      { refresh: write, restore: write } as never,
      { require } as never,
    );
    const links = new TelegramChannelInviteLinkRegistrationController(
      {} as never,
      { refreshInactive: write } as never,
      { require } as never,
    );
    for (const call of [
      () => emoji.refresh(user, 'c1'),
      () => emoji.restore(user, 'c1'),
      () => links.refreshInactive(user, 'c1', { mtprotoAccountId: 'a1' }),
    ])
      await expect(call()).rejects.toBeInstanceOf(ForbiddenException);
    expect(require.mock.calls).toEqual(
      Array(3).fill(['u1', 'channels.editAny']),
    );
    expect(write).not.toHaveBeenCalled();
  });
});
