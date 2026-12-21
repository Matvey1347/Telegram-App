import { TelegramSourceType } from '@prisma/client';
import {
  TELEGRAM_PRODUCTION_SYSTEM_BOT_SOURCE_ID,
  TELEGRAM_SYSTEM_BOT_SOURCE_ID,
  TelegramSourceAccessService,
} from '@api/telegram/shared/imports/telegram-source-access.service';

describe('TelegramSourceAccessService publishing capabilities', () => {
  it('keeps the built-in production bot available for advertising posts with inline buttons', async () => {
    const prisma = {
      telegramChannelSourceAccess: {
        findMany: jest.fn().mockResolvedValue([
          {
            channelId: 'channel-1',
            sourceId: TELEGRAM_PRODUCTION_SYSTEM_BOT_SOURCE_ID,
            sourceType: TelegramSourceType.BOT,
            role: 'ADMIN',
            publishingOrder: 2,
            canPostMessages: true,
            canEditMessages: false,
            canDeleteMessages: false,
            canInviteUsers: false,
            canManageInviteLinks: false,
            canViewStats: false,
            rawPermissions: null,
            lastCheckedAt: new Date('2026-08-27T15:57:23.000Z'),
          },
        ]),
      },
      telegramBotIntegration: { findMany: jest.fn().mockResolvedValue([]) },
      telegramUserAccountIntegration: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    const service = new TelegramSourceAccessService(prisma as never);

    const sources = await service.sourcesForChannel('workspace-1', 'channel-1');
    expect(sources).toHaveLength(1);
    expect(sources[0]?.sourceId).toBe(TELEGRAM_PRODUCTION_SYSTEM_BOT_SOURCE_ID);
    expect(sources[0]?.sourceType).toBe(TelegramSourceType.BOT);
    expect(sources[0]?.displayName).toBe('Production system bot');
    expect(sources[0]).toHaveProperty('publishingOrder', 2);
    expect(sources[0]?.permissions.canPostMessages).toBe(true);

    const capabilities = await service.publishingCapabilitiesForChannel(
      'workspace-1',
      'channel-1',
    );
    expect(capabilities).toMatchObject({ canPublishInlineButtons: true, captionLengthMax: 1024, isFallback: false });
    expect(capabilities.source?.sourceId).toBe(
      TELEGRAM_PRODUCTION_SYSTEM_BOT_SOURCE_ID,
    );
  });

  it('keeps MTProto as the preferred source while reporting a posting bot for inline buttons', async () => {
    const prisma = {
      telegramChannelSourceAccess: {
        findMany: jest.fn().mockResolvedValue([
          {
            channelId: 'channel-1',
            sourceId: 'account-1',
            sourceType: TelegramSourceType.MTPROTO,
            canPostMessages: true,
          },
          {
            channelId: 'channel-1',
            sourceId: TELEGRAM_SYSTEM_BOT_SOURCE_ID,
            sourceType: TelegramSourceType.BOT,
            canPostMessages: true,
          },
        ]),
      },
      telegramBotIntegration: { findMany: jest.fn().mockResolvedValue([]) },
      telegramUserAccountIntegration: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'account-1',
            label: 'Owner',
            username: 'owner',
            phoneMasked: null,
            firstName: 'Owner',
            lastName: null,
            photoUrl: null,
            isPremium: true,
            captionLengthMax: 2048,
            messageLengthMax: 4096,
            premiumCheckedAt: new Date('2026-08-13T12:00:00.000Z'),
            premiumCapabilities: { supportsCustomEmoji: true },
          },
        ]),
      },
    };
    const service = new TelegramSourceAccessService(prisma as never);

    const capabilities = await service.publishingCapabilitiesForChannel(
      'workspace-1',
      'channel-1',
    );

    expect(capabilities.source).toMatchObject({
      sourceId: 'account-1',
      sourceType: 'MTPROTO',
    });
    expect(capabilities.canPublishInlineButtons).toBe(true);
  });

  it.each([
    ['telegram_app_config', 2048, false],
    ['telegram_config', 1024, true],
  ])('shows the priority publisher capability with %s provenance', async (limitsSource, captionLengthMax, isFallback) => {
    const prisma = {
      telegramChannelSourceAccess: {
        findMany: jest.fn().mockResolvedValue(['recent', 'priority'].map((sourceId) => ({
          channelId: 'channel-1', sourceId, sourceType: TelegramSourceType.MTPROTO, canPostMessages: true,
        }))),
      },
      telegramBotIntegration: { findMany: jest.fn().mockResolvedValue([]) },
      telegramUserAccountIntegration: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'recent', lastCheckedAt: new Date('2026-11-30'), captionLengthMax: 1024 },
          {
            id: 'priority', lastCheckedAt: new Date('2026-11-01'), isPriorityPublisher: true,
            isPremium: true, captionLengthMax: 2048, premiumCheckedAt: new Date('2026-11-01'),
            premiumCapabilities: { limitsSource },
          },
        ]),
      },
    };
    const service = new TelegramSourceAccessService(prisma as never);
    await expect(service.publishingCapabilitiesForChannel('workspace-1', 'channel-1')).resolves.toMatchObject({
      source: { sourceId: 'priority' },
      captionLengthMax, isFallback,
    });
  });

  it('does not claim inline-button support from an MTProto-only source', async () => {
    const prisma = {
      telegramChannelSourceAccess: {
        findMany: jest.fn().mockResolvedValue([
          {
            channelId: 'channel-1',
            sourceId: 'account-1',
            sourceType: TelegramSourceType.MTPROTO,
            canPostMessages: true,
          },
        ]),
      },
      telegramBotIntegration: { findMany: jest.fn().mockResolvedValue([]) },
      telegramUserAccountIntegration: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'account-1',
            label: 'Owner',
            username: 'owner',
            phoneMasked: null,
            firstName: 'Owner',
            lastName: null,
            photoUrl: null,
            isPremium: false,
            captionLengthMax: 1024,
            messageLengthMax: 4096,
            premiumCheckedAt: null,
            premiumCapabilities: null,
          },
        ]),
      },
    };
    const service = new TelegramSourceAccessService(prisma as never);

    const capabilities = await service.publishingCapabilitiesForChannel(
      'workspace-1',
      'channel-1',
    );

    expect(capabilities.source?.sourceType).toBe('MTPROTO');
    expect(capabilities.canPublishInlineButtons).toBe(false);
  });

  it('filters publication-disabled MTProto accounts while preserving the built-in Bot API path', async () => {
    const prisma = {
      telegramChannelSourceAccess: {
        findMany: jest.fn().mockResolvedValue([
          {
            channelId: 'channel-1',
            sourceId: 'account-1',
            sourceType: TelegramSourceType.MTPROTO,
            canPostMessages: true,
          },
          {
            channelId: 'channel-1',
            sourceId: TELEGRAM_PRODUCTION_SYSTEM_BOT_SOURCE_ID,
            sourceType: TelegramSourceType.BOT,
            canPostMessages: true,
          },
        ]),
      },
      telegramBotIntegration: { findMany: jest.fn().mockResolvedValue([]) },
      telegramUserAccountIntegration: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    const service = new TelegramSourceAccessService(prisma as never);

    const capabilities = await service.publishingCapabilitiesForChannel(
      'workspace-1',
      'channel-1',
    );

    expect(prisma.telegramUserAccountIntegration.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ mtprotoPublishingEnabled: true }),
      }),
    );
    expect(capabilities.source?.sourceId).toBe(
      TELEGRAM_PRODUCTION_SYSTEM_BOT_SOURCE_ID,
    );
    expect(capabilities.canPublishInlineButtons).toBe(true);
  });
});
