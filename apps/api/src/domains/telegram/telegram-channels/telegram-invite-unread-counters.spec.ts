import { TelegramInviteSyncService } from './telegram-invite-sync.service';

describe('invite links Telegram did not confirm', () => {
  it('keeps the bot creator and full local title while accepting owner counters', async () => {
    const upsert = jest.fn().mockResolvedValue({ id: 'l' });
    const title = 'A'.repeat(40);
    const service: TelegramInviteSyncService = Object.assign(Object.create(TelegramInviteSyncService.prototype), {
      prisma: { telegramInviteLink: { findUnique: async () => ({ id: 'l', name: title, creatorTelegramUserId: '7', creatorFirstName: 'Nexeloq', joinedCount: 2, requestedCount: 1 }) } },
      telegramInvitePersistenceService: { upsertInviteLinkWithRequestedCountFallback: upsert },
      telegramChannelsSupportService: { notifyInviteLinksProgress: async () => undefined },
    });
    await service.persistInviteLinkFromRemote({
      workspaceId: 'w', channelId: 'c', maps: { memberByTelegramUserId: new Map(), memberByUsername: new Map() } as never,
      link: { url: 'https://t.me/+a', title: 'A'.repeat(32), telegramCreatorUserId: '7', creatorFirstName: 'Bot', usage: 9, requested: 3, revoked: false } as never,
      processedCount: 1, totalLinks: 1, warnings: [], progressStep: { current: 1, total: 1 },
    });
    expect(upsert.mock.calls[0][0].update).toMatchObject({ name: title, creatorFirstName: 'Nexeloq', joinedCount: 9, requestedCount: 3, isRevoked: false });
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
