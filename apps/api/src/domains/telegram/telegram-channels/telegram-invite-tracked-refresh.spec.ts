import { publishingDb } from './__fixtures__/publishing-invite-readers.fixture';
import { PublishingInviteReaders } from './publishing-invite-readers';
import { TelegramInviteSyncService } from './telegram-invite-sync.service';

const link = (n: number) => ({
  url: `https://t.me/+tracked_${n}`,
  creatorTelegramUserId: null,
});
const live = {
  usage: 5,
  requested: 1,
  usageObserved: true,
  requestedObserved: true,
};

/** A nightly refresh of three tracked links through an account that also publishes. */
function nightly(
  read: jest.Mock,
  upcoming = jest.fn().mockResolvedValue(null),
) {
  const accounts = { findMany: jest.fn().mockResolvedValue([]) };
  const links = { updateMany: jest.fn() };
  const service = Object.assign(
    Object.create(
      TelegramInviteSyncService.prototype,
    ) as TelegramInviteSyncService,
    {
      prisma: {
        telegramUserAccountIntegration: accounts,
        telegramInviteLink: links,
      },
      mtprotoClient: { getChannelInviteLink: read },
      telegramChannelAccessService: { accountCredentials: () => ({}) },
      telegramInviteAttributionService: {
        buildInviteAttributionMaps: async () => ({}),
      },
    },
  );
  const persist = jest
    .spyOn(service, 'persistInviteLinkFromRemote')
    .mockResolvedValue({ upserted: {} } as never);
  jest
    .spyOn(service, 'recordSingleInviteObservation')
    .mockResolvedValue(undefined as never);
  const remote = { scope: 'ALL_ADMINS', warnings: [] as string[] };
  const run = () =>
    (
      service as unknown as {
        refreshTrackedCampaignLinks(input: unknown): Promise<unknown>;
      }
    ).refreshTrackedCampaignLinks({
      workspaceId: 'w',
      channelId: 'c',
      account: { id: 'publisher', mtprotoPublishingEnabled: true },
      trackedLinks: [1, 2, 3].map(link),
      channelReference: {},
      remote,
      affectedCampaignIds: new Set(),
      publishers: new PublishingInviteReaders(
        publishingDb(upcoming) as never,
        () => Date.parse('2026-12-26T00:00:00Z'),
      ),
    });
  return { accounts, links, persist, remote, run };
}

describe('nightly refresh of tracked links through a publishing account', () => {
  it.each(['error', 'swallowed'])(
    'stops at the first rate limit (%s) and leaves the remaining links as they were',
    async (kind) => {
      const limit = new Error('A wait of 45 seconds is required');
      const read = jest
        .fn()
        .mockResolvedValueOnce(live)
        .mockImplementationOnce(
          async (input: { onReadError(error: unknown): void }) => {
            if (kind === 'error') throw limit;
            input.onReadError(limit);
            return { ...live, requestedObserved: false };
          },
        );
      const { links, remote, run } = nightly(read);
      await run();
      expect(read).toHaveBeenCalledTimes(2);
      expect(links.updateMany).not.toHaveBeenCalled();
      expect(remote.scope).toBe('PARTIAL_ADMINS');
      expect(remote.warnings.join()).toContain('2 tracked');
    },
  );

  it('stops before the next link when a publication comes close', async () => {
    const read = jest.fn().mockResolvedValue(live);
    const { run, persist } = nightly(
      read,
      jest.fn().mockResolvedValueOnce(null).mockResolvedValue({ id: 'post' }),
    );
    await run();
    expect(read).toHaveBeenCalledTimes(1);
    expect(persist).toHaveBeenCalledWith(
      expect.objectContaining({ keepCreatorPhoto: true }),
    );
  });

  it('asks only non-publishing accounts to help with an unreadable link', async () => {
    const { accounts, links, run } = nightly(
      jest.fn().mockRejectedValue(new Error('CHAT_ADMIN_REQUIRED')),
    );
    await run();
    // An unreadable link is only marked as not observed: no counter, no revocation.
    expect(links.updateMany).toHaveBeenCalledTimes(3);
    for (const [input] of links.updateMany.mock.calls)
      expect(input.data).toEqual({
        joinedObserved: false,
        requestedObserved: false,
      });
    expect(accounts.findMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        workspaceId: 'w',
        mtprotoPublishingEnabled: false,
      }),
    });
  });

  it.each([
    [true, undefined],
    [undefined, null],
  ])(
    'keeps a stored creator photo when the reader skips photos (%s)',
    async (keepCreatorPhoto, expected) => {
      const upsert = jest.fn().mockResolvedValue({});
      const service: TelegramInviteSyncService = Object.assign(
        Object.create(TelegramInviteSyncService.prototype),
        {
          prisma: {
            telegramInviteLink: {
              findUnique: async () => ({
                id: 'l',
                creatorTelegramUserId: '1',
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
      await service.persistInviteLinkFromRemote({
        workspaceId: 'w',
        channelId: 'c',
        maps: { memberByTelegramUserId: new Map(), memberByUsername: new Map() } as never,
        link: {
          ...live,
          url: 'https://t.me/+a',
          telegramCreatorUserId: '1',
          creatorFirstName: 'Name',
          creatorPhotoUrl: null,
        } as never,
        processedCount: 1,
        totalLinks: 1,
        warnings: [],
        progressStep: { current: 1, total: 1 },
        keepCreatorPhoto,
      });
      expect(upsert.mock.calls[0][0].update.creatorPhotoUrl).toBe(expected);
    },
  );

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
