import { ForbiddenException } from '@nestjs/common';
import { TelegramBotsController } from './telegram-bots.controller';

describe('TelegramBotsController write authorization', () => {
  const user = { sub: 'user-1' } as never;
  const d = {} as never;
  const setup = (granted: string[]) => {
    const ok = () => jest.fn().mockResolvedValue({});
    const service = {
      findAll: ok(),
      create: ok(),
      update: ok(),
      switchApplication: ok(),
      upsertRuntime: ok(),
      checkRuntime: ok(),
      updateRuntimeProfile: ok(),
      enableRuntime: ok(),
      disableRuntime: ok(),
      removeRuntime: ok(),
      remove: ok(),
    };
    const configured = {
      refreshSystemBotAvatars: ok(),
      updateSystemBotProfile: ok(),
      refreshFinanceBotAvatars: ok(),
      updateFinanceBotProfile: ok(),
    };
    const authorization = {
      require: jest.fn(async (_u: string, key: string) => {
        if (!granted.includes(key)) throw new ForbiddenException(key);
      }),
    };
    return {
      controller: new TelegramBotsController(
        service as never,
        configured as never,
        authorization as never,
      ),
      service,
    };
  };

  const cases: Array<
    [string, (c: TelegramBotsController) => Promise<unknown>]
  > = [
    ['bots.create', (c) => c.create(user, d)],
    ['bots.editAny', (c) => c.update(user, 'b', d)],
    [
      'bots.editAny',
      (c) => c.updateRuntimeProfile(user, 'b', 'LOCAL', d, undefined),
    ],
    ['bots.deleteAny', (c) => c.remove(user, 'b')],
    ['bots.manageCredentials', (c) => c.switchApplication(user, 'b', d)],
    ['bots.manageCredentials', (c) => c.upsertRuntime(user, 'b', 'LOCAL', d)],
    ['bots.manageRuntime', (c) => c.checkRuntime(user, 'b', 'LOCAL')],
    ['bots.manageRuntime', (c) => c.enableRuntime(user, 'b', 'LOCAL')],
    ['bots.manageRuntime', (c) => c.disableRuntime(user, 'b', 'LOCAL')],
    ['bots.manageRuntime', (c) => c.removeRuntime(user, 'b', 'LOCAL')],
    ['systemBots.manage', (c) => c.refreshConfiguredSystemAvatars(user)],
    [
      'systemBots.manage',
      (c) => c.updateConfiguredSystemProfile(user, 'LOCAL', d),
    ],
    ['systemBots.manage', (c) => c.refreshConfiguredFinanceAvatars(user)],
    [
      'systemBots.manage',
      (c) => c.updateConfiguredFinanceProfile(user, 'LOCAL', d),
    ],
  ];

  it('investor (view only) is forbidden everywhere and can still read', async () => {
    const { controller, service } = setup(['bots.view']);
    for (const [, call] of cases) {
      await expect(call(controller)).rejects.toBeInstanceOf(ForbiddenException);
    }
    expect(service.create).not.toHaveBeenCalled();
    expect(service.remove).not.toHaveBeenCalled();
    await controller.findAll(user);
    expect(service.findAll).toHaveBeenCalled();
  });

  it('each endpoint requires exactly its own permission key', async () => {
    const all = [...new Set(cases.map(([k]) => k))];
    for (const [key, call] of cases) {
      await expect(call(setup([key]).controller)).resolves.not.toBeUndefined();
      const others = setup(all.filter((k) => k !== key));
      await expect(call(others.controller)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    }
  });
});
