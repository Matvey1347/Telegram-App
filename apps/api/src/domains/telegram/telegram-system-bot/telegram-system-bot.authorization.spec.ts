import { ForbiddenException } from '@nestjs/common';
import { TelegramSystemBotController } from './telegram-system-bot.controller';

describe('TelegramSystemBotController write authorization', () => {
  const user = { sub: 'user-1' } as never;
  const d = {} as never;
  const setup = (granted: string[], receivesUpdates = true) => {
    const ok = () => jest.fn().mockResolvedValue({});
    const connections = {
      workflowScopeForUser: ok(),
      switchWorkspaceForUser: ok(),
      status: ok(),
    };
    const notifications = {
      createNotificationGroupLink: ok(),
      disconnectNotificationGroup: ok(),
      notificationGroupStatus: ok(),
    };
    const postImports = { prepare: ok(), cancel: ok(), sendPreview: ok() };
    const workspace = {
      resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('w1'),
    };
    const authorization = {
      require: jest.fn(async (_u: string, key: string) => {
        if (!granted.includes(key)) throw new ForbiddenException(key);
      }),
    };
    return {
      controller: new TelegramSystemBotController(
        connections as never,
        notifications as never,
        {
          receivesUpdates: jest.fn().mockResolvedValue(receivesUpdates),
        } as never,
        {} as never,
        postImports as never,
        workspace as never,
        authorization as never,
      ),
      postImports,
      notifications,
    };
  };

  const cases: Array<
    [string, (c: TelegramSystemBotController) => Promise<unknown>]
  > = [
    ['posts.create', (c) => c.preparePostImport(user, { mode: 'x' } as never)],
    ['posts.create', (c) => c.cancelPostImport(user, 'w')],
    ['posts.create', (c) => c.sendPostPreview(user, d)],
    ['systemBots.manage', (c) => c.createNotificationGroupLink(user)],
    ['systemBots.manage', (c) => c.disconnectNotificationGroup(user)],
  ];

  it('investor (view only) is forbidden to write but can read status', async () => {
    const { controller, postImports, notifications } = setup([
      'systemBots.view',
    ]);
    for (const [, call] of cases) {
      await expect(call(controller)).rejects.toBeInstanceOf(ForbiddenException);
    }
    expect(postImports.prepare).not.toHaveBeenCalled();
    expect(notifications.disconnectNotificationGroup).not.toHaveBeenCalled();
    await controller.notificationGroup(user);
    expect(notifications.notificationGroupStatus).toHaveBeenCalled();
  });

  it('refuses an import before the bot asks for a post when its messages do not arrive here', async () => {
    const { controller, postImports } = setup(['posts.create'], false);
    await expect(cases[0][1](controller)).rejects.toMatchObject({
      response: { code: 'TELEGRAM_SYSTEM_BOT_NOT_LISTENING' },
    });
    expect(postImports.prepare).not.toHaveBeenCalled();
  });

  it('each endpoint requires exactly its own permission key', async () => {
    const all = [...new Set(cases.map(([k]) => k))];
    for (const [key, call] of cases) {
      await expect(call(setup([key]).controller)).resolves.not.toBeUndefined();
      await expect(
        call(setup(all.filter((k) => k !== key)).controller),
      ).rejects.toBeInstanceOf(ForbiddenException);
    }
  });
});
