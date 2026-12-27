import sharp from 'sharp';
import { TelegramBotRuntimeEnvironment } from '@prisma/client';
import { SystemBotBrandingStartupService } from './system-bot-branding-startup.service';

const values: Record<string, string> = {
  TELEGRAM_SYSTEM_BOT_DASHBOARD_WORKSPACE_ID: 'business-workspace',
  TELEGRAM_SYSTEM_BOT_ENVIRONMENT: 'LOCAL',
  TELEGRAM_SYSTEM_BOT_LOCAL_USERNAME: 'system_dev_bot',
  TELEGRAM_SYSTEM_BOT_LOCAL_TOKEN: 'local-token',
};
const config = { get: jest.fn((name: string) => values[name]) };
const prisma = {
  telegramConfiguredBotAvatar: {
    findUnique: jest.fn<
      Promise<{ profileAssetHash: string } | null>,
      [unknown]
    >(),
    upsert: jest.fn<
      Promise<void>,
      [
        {
          create: {
            profileAssetHash: string;
            environment: TelegramBotRuntimeEnvironment;
          };
        },
      ]
    >(),
  },
};
const botApi = {
  setMyProfilePhoto: jest.fn<Promise<void>, [string, Buffer]>(),
};
const service = new SystemBotBrandingStartupService(
  config as never,
  prisma as never,
  botApi as never,
);

beforeEach(() => {
  jest.clearAllMocks();
  values.TELEGRAM_SYSTEM_BOT_LOCAL_USERNAME = 'system_dev_bot';
  values.TELEGRAM_SYSTEM_BOT_LOCAL_TOKEN = 'local-token';
  prisma.telegramConfiguredBotAvatar.findUnique.mockResolvedValue(null);
  botApi.setMyProfilePhoto.mockResolvedValue(undefined);
});

describe('SystemBotBrandingStartupService', () => {
  it('sets the bundled white-backed System bot photo only when the asset changes', async () => {
    await service.onModuleInit();
    expect(botApi.setMyProfilePhoto).toHaveBeenCalledWith(
      'local-token',
      expect.any(Buffer),
    );
    const photo = botApi.setMyProfilePhoto.mock.calls[0][1];
    const corner = await sharp(photo)
      .extract({ left: 0, top: 0, width: 1, height: 1 })
      .raw()
      .toBuffer();
    expect(corner[0]).toBeGreaterThan(245);
    const hash =
      prisma.telegramConfiguredBotAvatar.upsert.mock.calls[0][0].create
        .profileAssetHash;
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    prisma.telegramConfiguredBotAvatar.findUnique.mockResolvedValue({
      profileAssetHash: hash,
    });
    botApi.setMyProfilePhoto.mockClear();
    await service.onModuleInit();
    expect(botApi.setMyProfilePhoto).not.toHaveBeenCalled();
  });

  it('sends the green System bot photo to Telegram, not the blue classic logo', async () => {
    await service.onModuleInit();
    const photo = botApi.setMyProfilePhoto.mock.calls[0][1];
    const { data } = await sharp(photo).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    let red = 0;
    let green = 0;
    let blue = 0;
    for (let index = 0; index < data.length; index += 3) {
      red += data[index];
      green += data[index + 1];
      blue += data[index + 2];
    }
    expect(green).toBeGreaterThan(blue);
    expect(green).toBeGreaterThan(red);
  });

  it.each(['LOCAL', 'PRODUCTION'] as const)(
    'sends the calm brand green for %s, not a neon one',
    async (environment) => {
      const selected = values.TELEGRAM_SYSTEM_BOT_ENVIRONMENT;
      values.TELEGRAM_SYSTEM_BOT_ENVIRONMENT = environment;
      values[`TELEGRAM_SYSTEM_BOT_${environment}_USERNAME`] = 'selected_bot';
      values[`TELEGRAM_SYSTEM_BOT_${environment}_TOKEN`] = 'selected-token';
      try {
        await service.onModuleInit();
        const photo = botApi.setMyProfilePhoto.mock.calls[0][1];
        const data = await sharp(photo).removeAlpha().raw().toBuffer();
        let green = 0;
        let neon = 0;
        for (let index = 0; index < data.length; index += 3) {
          const [r, g, b] = data.subarray(index, index + 3);
          if (g - Math.max(r, b) <= 40) continue;
          green += 1;
          if (g > 245 && r < 60) neon += 1;
        }
        expect(green).toBeGreaterThan(0);
        expect(neon / green).toBeLessThan(0.01);
      } finally {
        values.TELEGRAM_SYSTEM_BOT_ENVIRONMENT = selected;
      }
    },
  );

  it('does not touch the bot on a stand with a closed transport', async () => {
    const previous = process.env.TELEGRAM_TRANSPORT_DISABLED;
    process.env.TELEGRAM_TRANSPORT_DISABLED = 'true';
    try {
      await service.onModuleInit();
      expect(botApi.setMyProfilePhoto).not.toHaveBeenCalled();
      expect(prisma.telegramConfiguredBotAvatar.upsert).not.toHaveBeenCalled();
    } finally {
      if (previous === undefined) delete process.env.TELEGRAM_TRANSPORT_DISABLED;
      else process.env.TELEGRAM_TRANSPORT_DISABLED = previous;
    }
  });

  it('does not save a hash if Telegram rejects the photo', async () => {
    botApi.setMyProfilePhoto.mockRejectedValue(
      new Error('Telegram unavailable'),
    );
    await service.onModuleInit();
    expect(prisma.telegramConfiguredBotAvatar.upsert).not.toHaveBeenCalled();
  });

  it('does no work without a selected runtime', async () => {
    const selected = values.TELEGRAM_SYSTEM_BOT_ENVIRONMENT;
    delete values.TELEGRAM_SYSTEM_BOT_ENVIRONMENT;
    try {
      await service.onModuleInit();
      expect(
        prisma.telegramConfiguredBotAvatar.findUnique,
      ).not.toHaveBeenCalled();
    } finally {
      values.TELEGRAM_SYSTEM_BOT_ENVIRONMENT = selected;
    }
  });
  it.each(['LOCAL', 'PRODUCTION'] as const)(
    'uses the exact validated Prisma environment for %s',
    async (environment) => {
      const selected = values.TELEGRAM_SYSTEM_BOT_ENVIRONMENT;
      values.TELEGRAM_SYSTEM_BOT_ENVIRONMENT = environment;
      values[`TELEGRAM_SYSTEM_BOT_${environment}_USERNAME`] = 'selected_bot';
      values[`TELEGRAM_SYSTEM_BOT_${environment}_TOKEN`] = 'selected-token';
      try {
        await service.onModuleInit();
        const [query] = prisma.telegramConfiguredBotAvatar.findUnique.mock
          .calls[0] as unknown as [
          {
            where: {
              workspaceId_kind_environment: {
                environment: TelegramBotRuntimeEnvironment;
              };
            };
          },
        ];
        const [saved] = prisma.telegramConfiguredBotAvatar.upsert.mock
          .calls[0] as unknown as [
          { create: { environment: TelegramBotRuntimeEnvironment } },
        ];
        expect(query.where.workspaceId_kind_environment.environment).toBe(
          TelegramBotRuntimeEnvironment[environment],
        );
        expect(saved.create.environment).toBe(
          TelegramBotRuntimeEnvironment[environment],
        );
        expect(botApi.setMyProfilePhoto).toHaveBeenCalledWith(
          'selected-token',
          expect.any(Buffer),
        );
      } finally {
        values.TELEGRAM_SYSTEM_BOT_ENVIRONMENT = selected;
      }
    },
  );
  it.each(['local', 'STAGING', ''])(
    'does not touch DB or Telegram for unsupported runtime %s',
    async (environment) => {
      const selected = values.TELEGRAM_SYSTEM_BOT_ENVIRONMENT;
      values.TELEGRAM_SYSTEM_BOT_ENVIRONMENT = environment;
      try {
        await service.onModuleInit();
        expect(
          prisma.telegramConfiguredBotAvatar.findUnique,
        ).not.toHaveBeenCalled();
        expect(
          prisma.telegramConfiguredBotAvatar.upsert,
        ).not.toHaveBeenCalled();
        expect(botApi.setMyProfilePhoto).not.toHaveBeenCalled();
      } finally {
        values.TELEGRAM_SYSTEM_BOT_ENVIRONMENT = selected;
      }
    },
  );
});
