import { ConfiguredBotAnalyticsService } from './configured-bot-analytics.service';

/** The owner's stand: a database copy, a closed transport and, optionally, the dev bot token. */
function stand(values: Record<string, string>) {
  const botApi = {
    getMe: jest.fn(),
    getUserProfilePhotos: jest.fn(),
    getFile: jest.fn(),
    downloadFile: jest.fn(),
    downloadUsernameProfilePhoto: jest.fn(),
    setMyName: jest.fn(),
    setMyDescription: jest.fn(),
  };
  const workspace = {
    resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace'),
    requireWorkspaceRole: jest
      .fn()
      .mockResolvedValue({ workspaceId: 'workspace' }),
  };
  const prisma = {
    telegramSystemBotConnection: { count: jest.fn().mockResolvedValue(4) },
    telegramConfiguredBotAvatar: {
      findMany: jest.fn().mockResolvedValue([
        {
          environment: 'PRODUCTION',
          username: 'system_bot',
          displayName: 'System',
          description: null,
        },
      ]),
      findUnique: jest.fn().mockResolvedValue(null),
    },
  };
  const config = { get: jest.fn((name: string) => values[name]) };
  const service = new ConfiguredBotAnalyticsService(
    config as never,
    prisma as never,
    workspace as never,
    botApi as never,
  );
  const calls = () =>
    Object.values(botApi).reduce(
      (total, method) => total + method.mock.calls.length,
      0,
    );
  return { service, calls };
}

const shown = {
  TELEGRAM_SYSTEM_BOT_DASHBOARD_WORKSPACE_ID: 'workspace',
  TELEGRAM_SYSTEM_BOT_PRODUCTION_USERNAME: 'system_bot',
};
const withDevBot = {
  ...shown,
  TELEGRAM_SYSTEM_BOT_ENVIRONMENT: 'LOCAL',
  TELEGRAM_SYSTEM_BOT_LOCAL_USERNAME: 'dev_bot',
  TELEGRAM_SYSTEM_BOT_LOCAL_TOKEN: 'dev-token',
};

describe('system bot on a local stand', () => {
  const previous = process.env.TELEGRAM_TRANSPORT_DISABLED;
  beforeEach(() => {
    process.env.TELEGRAM_TRANSPORT_DISABLED = 'true';
  });
  afterEach(() => {
    if (previous === undefined) delete process.env.TELEGRAM_TRANSPORT_DISABLED;
    else process.env.TELEGRAM_TRANSPORT_DISABLED = previous;
  });

  it('is shown with its figures by its name alone, without a token or a Telegram call', async () => {
    const { service, calls } = stand(shown);
    const { systemBot } = await service.overview('owner');
    expect(systemBot?.analytics.registeredUsers).toBe(4);
    expect(systemBot?.runtimes).toEqual([
      expect.objectContaining({
        environment: 'PRODUCTION',
        name: 'System',
        configured: false,
      }),
    ]);
    expect(calls()).toBe(0);
  });

  it.each(['LOCAL', 'PRODUCTION'] as const)(
    'refuses to edit or refresh the %s bot before any Telegram call',
    async (environment) => {
      const { service, calls } = stand(withDevBot);
      await expect(
        service.updateSystemBotProfile('owner', environment, { name: 'New' }),
      ).rejects.toThrow();
      await expect(service.refreshSystemBotAvatars('owner')).rejects.toThrow();
      await expect(
        service.systemBotAvatar('owner', environment),
      ).rejects.toThrow();
      expect(calls()).toBe(0);
    },
  );
});
