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
  jest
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
      publishers: new PublishingInviteReaders(publishingDb(upcoming) as never),
    });
  return { accounts, links, remote, run };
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
    const { run } = nightly(
      read,
      jest.fn().mockResolvedValueOnce(null).mockResolvedValue({ id: 'post' }),
    );
    await run();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('asks only non-publishing accounts to help with an unreadable link', async () => {
    const { accounts, run } = nightly(
      jest.fn().mockRejectedValue(new Error('CHAT_ADMIN_REQUIRED')),
    );
    await run();
    expect(accounts.findMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        workspaceId: 'w',
        mtprotoPublishingEnabled: false,
      }),
    });
  });
});
