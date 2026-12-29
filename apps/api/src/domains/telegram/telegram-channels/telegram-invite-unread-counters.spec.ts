import { TelegramInviteSyncService } from './telegram-invite-sync.service';

describe('invite links Telegram did not confirm', () => {
  afterEach(() => jest.restoreAllMocks());
  it('keeps the previous creator photo when the photo could not be read', async () => {
    const upsert = jest.fn().mockResolvedValue({ id: 'l' });
    const service: TelegramInviteSyncService = Object.assign(Object.create(TelegramInviteSyncService.prototype), {
      prisma: { telegramInviteLink: { findUnique: async () => ({ id: 'l', creatorTelegramUserId: '101', creatorPhotoUrl: 'old-photo' }) } },
      telegramInvitePersistenceService: { upsertInviteLinkWithRequestedCountFallback: upsert },
      telegramChannelsSupportService: { notifyInviteLinksProgress: async () => undefined },
    });
    await service.persistInviteLinkFromRemote({ workspaceId: 'w', channelId: 'c',
      maps: { memberByTelegramUserId: new Map(), memberByUsername: new Map() } as never,
      link: { url: 'https://t.me/+a', telegramCreatorUserId: '101', creatorFirstName: 'Admin', creatorPhotoUrl: null, creatorPhotoObserved: false, usage: 0, requested: 0 } as never,
      processedCount: 1, totalLinks: 1, warnings: [], progressStep: { current: 1, total: 1 } });
    expect(upsert.mock.calls[0][0].update.creatorPhotoUrl).toBeUndefined();
  });
  it('reconciles a bot snapshot under the event lock instead of overwriting live counts', async () => {
    jest.replaceProperty(process, 'env', { ...process.env, TELEGRAM_SYSTEM_BOT_PRODUCTION_TOKEN: '7:dummy' });
    try {
      const upsertSnapshot = jest.fn().mockResolvedValue({ link: { id: 'l', joinedCount: 6, requestedCount: 2 }, snapshotWritten: true });
      const upsert = jest.fn();
      const service: TelegramInviteSyncService = Object.assign(Object.create(TelegramInviteSyncService.prototype), {
        prisma: { telegramInviteLink: { findUnique: async () => ({ id: 'l', name: 'Link', creatorTelegramUserId: '7', creatorFirstName: 'Nexeloq', joinedCount: 2, requestedCount: 1 }) } },
        telegramInvitePersistenceService: { upsertInviteLinkWithRequestedCountFallback: upsert },
        telegramChannelsSupportService: { notifyInviteLinksProgress: async () => undefined },
        botCounters: { upsertSnapshot },
      });
      const startedAt = new Date('2026-12-26T12:00:00Z'), finishedAt = new Date('2026-12-26T12:00:01Z');
      await service.persistInviteLinkFromRemote({ workspaceId: 'w', channelId: 'c', chatId: '1234567890',
        maps: { memberByTelegramUserId: new Map(), memberByUsername: new Map() } as never,
        link: { url: 'https://t.me/+a', title: 'Link', telegramCreatorUserId: '7', usage: 5, requested: 1, revoked: false, joinedReadStartedAt: startedAt, joinedReadFinishedAt: finishedAt } as never,
        processedCount: 1, totalLinks: 1, warnings: [], progressStep: { current: 1, total: 1 } });
      expect(upsert).not.toHaveBeenCalled();
      expect(upsertSnapshot).toHaveBeenCalledWith(expect.objectContaining({ chatId: '1234567890', joined: { value: 5, startedAt, finishedAt } }));
    } finally { jest.restoreAllMocks(); }
  });
  it('does not erase a known bot creator when a read omits its identity', async () => {
    jest.replaceProperty(process, 'env', { ...process.env, TELEGRAM_SYSTEM_BOT_PRODUCTION_TOKEN: '7:dummy' });
    const upsertSnapshot = jest.fn().mockResolvedValue({ link: { id: 'l' }, snapshotWritten: false });
    const service: TelegramInviteSyncService = Object.assign(Object.create(TelegramInviteSyncService.prototype), {
      prisma: { telegramInviteLink: { findUnique: async () => ({ id: 'l', name: 'Link', creatorTelegramUserId: '7', creatorFirstName: 'Nexeloq', joinedCount: 2, requestedCount: 1 }) } },
      telegramChannelsSupportService: { notifyInviteLinksProgress: async () => undefined }, botCounters: { upsertSnapshot },
    });
    await service.persistInviteLinkFromRemote({ workspaceId: 'w', channelId: 'c', chatId: '1234567890',
      maps: { memberByTelegramUserId: new Map(), memberByUsername: new Map() } as never,
      link: { url: 'https://t.me/+a', title: 'Link', telegramCreatorUserId: '', creatorUsername: null, creatorFirstName: null, creatorLastName: null, creatorPhotoUrl: null, usage: 0, requested: 0, usageObserved: false, requestedObserved: false, revokedObserved: false } as never,
      processedCount: 1, totalLinks: 1, warnings: [], progressStep: { current: 1, total: 1 } });
    expect(upsertSnapshot.mock.calls[0][0].update).toMatchObject({ creatorTelegramUserId: undefined, creatorFirstName: undefined, isRevoked: undefined });
  });
  it('keeps the bot creator and full local title while accepting owner counters', async () => {
    jest.replaceProperty(process, 'env', { ...process.env, TELEGRAM_SYSTEM_BOT_PRODUCTION_TOKEN: '7:dummy' });
    const upsert = jest.fn().mockResolvedValue({ link: { id: 'l' }, snapshotWritten: false });
    const title = 'A'.repeat(40);
    const service: TelegramInviteSyncService = Object.assign(Object.create(TelegramInviteSyncService.prototype), {
      prisma: { telegramInviteLink: { findUnique: async () => ({ id: 'l', name: title, creatorTelegramUserId: '7', creatorFirstName: 'Nexeloq', joinedCount: 2, requestedCount: 1 }) } },
      botCounters: { upsertSnapshot: upsert },
      telegramChannelsSupportService: { notifyInviteLinksProgress: async () => undefined },
    });
    await service.persistInviteLinkFromRemote({
      workspaceId: 'w', channelId: 'c', chatId: '1234567890', maps: { memberByTelegramUserId: new Map(), memberByUsername: new Map() } as never,
      link: { url: 'https://t.me/+a', title: 'A'.repeat(32), telegramCreatorUserId: '7', creatorFirstName: 'Bot', usage: 9, requested: 3, revoked: false } as never,
      processedCount: 1, totalLinks: 1, warnings: [], progressStep: { current: 1, total: 1 },
    });
    expect(upsert.mock.calls[0][0].update).toMatchObject({ name: title, creatorFirstName: 'Nexeloq', isRevoked: false });
  });
  it('keeps the last counters and gives no snapshot value when Telegram refuses them', async () => {
    const upsert = jest.fn().mockResolvedValue({ id: 'l' });
    const service: TelegramInviteSyncService = Object.assign(
      Object.create(TelegramInviteSyncService.prototype),
      {
        prisma: {
          telegramInviteLink: {
            findUnique: async () => ({
              id: 'l',
              joinedCount: 40,
              requestedCount: 7,
            }),
          },
        },
        telegramInvitePersistenceService: {
          upsertInviteLinkWithRequestedCountFallback: upsert,
        },
        telegramChannelsSupportService: {
          notifyInviteLinksProgress: async () => undefined,
        },
      },
    );
    const saved = await service.persistInviteLinkFromRemote({
      workspaceId: 'w',
      channelId: 'c',
      maps: { memberByTelegramUserId: new Map(), memberByUsername: new Map() } as never,
      link: {
        url: 'https://t.me/+a',
        usage: 0,
        requested: 0,
        usageObserved: false,
        requestedObserved: false,
      } as never,
      processedCount: 1,
      totalLinks: 1,
      warnings: [],
      progressStep: { current: 1, total: 1 },
    });
    const { update } = upsert.mock.calls[0][0];
    expect(update).toMatchObject({
      joinedObserved: false,
      requestedObserved: false,
    });
    expect([update.joinedCount, update.requestedCount, update.lastSyncedAt]).toEqual([undefined, undefined, undefined]);
    expect(saved).toMatchObject({
      joinedObservation: null,
      requestedObservation: null,
    });
  });
});
