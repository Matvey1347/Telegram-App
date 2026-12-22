import { TelegramSourceType } from '@prisma/client';
import { TelegramSourceAccessService } from './telegram-source-access.service';

const access = (
  channelId: string,
  sourceId: string,
  sourceType: TelegramSourceType,
  canPostMessages = true,
) => ({ channelId, sourceId, sourceType, canPostMessages });
const bot = (channelId: string, sourceId: string, canPost = true) =>
  access(channelId, sourceId, TelegramSourceType.BOT, canPost);
const account = (channelId: string, sourceId: string, canPost = true) =>
  access(channelId, sourceId, TelegramSourceType.MTPROTO, canPost);

function setup(rows: unknown[], bots: unknown[], accounts: unknown[]) {
  const prisma = {
    telegramChannelSourceAccess: {
      findMany: jest.fn().mockResolvedValue(rows),
    },
    telegramBotIntegration: { findMany: jest.fn().mockResolvedValue(bots) },
    telegramUserAccountIntegration: {
      findMany: jest.fn().mockResolvedValue(accounts),
    },
  };
  const service = new TelegramSourceAccessService(prisma as never);
  return { prisma, service };
}

const botFallback = {
  captionLengthMax: 1024,
  messageLengthMax: 4096,
  maxUploadFileSizeMb: null,
  supportsCustomEmoji: false,
  checkedAt: null,
};

describe('publication source selection', () => {
  it('selects a source per channel: account, bot, built-in bot or none', async () => {
    const { service } = setup(
      [
        account('mtproto', 'no-rights', false),
        account('mtproto', 'account'),
        bot('bot', 'muted-bot', false),
        bot('bot', 'removed-bot'),
        account('bot', 'disabled-account'),
        bot('bot', 'own-bot'),
        bot('bot', 'system-bot'),
        bot('system', 'system-bot'),
        bot('none', 'removed-bot'),
        account('none', 'no-rights', false),
      ],
      [
        { id: 'muted-bot', label: 'Muted', runtimeInstances: [] },
        {
          id: 'own-bot',
          label: 'Own',
          runtimeInstances: [{ username: 'own_bot' }],
        },
      ],
      [
        {
          id: 'account',
          phoneMasked: '+1***',
          isPremium: false,
          captionLengthMax: null,
          messageLengthMax: null,
          premiumCheckedAt: new Date('2026-12-01T00:00:00Z'),
          premiumCapabilities: {
            maxUploadFileSizeMb: 2000,
            limitsSource: 'fallback',
          },
        },
        { id: 'no-rights' },
      ],
    );

    const result = await service.publishingCapabilitiesForChannels('ws', [
      'mtproto',
      'bot',
      'system',
      'none',
      'mtproto',
      '',
    ]);

    expect([...result.keys()]).toEqual(['mtproto', 'bot', 'system', 'none']);
    expect(result.get('mtproto')).toEqual({
      ...botFallback,
      source: {
        sourceId: 'account',
        sourceType: 'MTPROTO',
        displayName: '+1***',
        avatarUrl: null,
        isPremium: false,
      },
      maxUploadFileSizeMb: 2000,
      canPublishInlineButtons: false,
      checkedAt: '2026-12-01T00:00:00.000Z',
      isFallback: true,
    });
    expect(result.get('bot')).toEqual({
      ...botFallback,
      source: {
        sourceId: 'own-bot',
        sourceType: 'BOT',
        displayName: '@own_bot',
        avatarUrl: null,
        isPremium: false,
      },
      canPublishInlineButtons: true,
      isFallback: false,
    });
    expect(result.get('system')?.source?.displayName).toBe('System bot');
    expect(result.get('none')).toEqual({
      ...botFallback,
      source: null,
      canPublishInlineButtons: false,
      isFallback: true,
    });
  });

  it('reads only usable integrations of the workspace in one pass', async () => {
    const { prisma, service } = setup(
      [bot('one', 'own-bot'), account('two', 'account')],
      [],
      [],
    );

    await service.publishingCapabilitiesForChannels('ws', ['one', 'two']);

    expect(prisma.telegramChannelSourceAccess.findMany.mock.calls).toEqual([
      [
        {
          where: { workspaceId: 'ws', channelId: { in: ['one', 'two'] } },
          orderBy: [{ role: 'asc' }, { updatedAt: 'desc' }],
        },
      ],
    ]);
    expect(prisma.telegramBotIntegration.findMany).toHaveBeenCalledWith({
      where: { workspaceId: 'ws', isActive: true, id: { in: ['own-bot'] } },
      include: {
        runtimeInstances: { orderBy: { environment: 'desc' }, take: 1 },
      },
    });
    expect(prisma.telegramUserAccountIntegration.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          workspaceId: 'ws',
          isActive: true,
          mtprotoPublishingEnabled: true,
          status: 'connected',
          sessionEncrypted: { not: null },
          sessionIv: { not: null },
          sessionAuthTag: { not: null },
          id: { in: ['account'] },
        },
      }),
    );
  });

  it('answers without database reads when no channel is given', async () => {
    const { prisma, service } = setup([], [], []);

    await expect(
      service.publishingCapabilitiesForChannels('ws', ['']),
    ).resolves.toEqual(new Map());
    expect(prisma.telegramChannelSourceAccess.findMany).not.toHaveBeenCalled();
  });
});
