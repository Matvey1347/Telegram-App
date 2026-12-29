import { TelegramChannelReadModelsService } from './telegram-channel-read-models.service';

describe('TelegramChannelReadModelsService', () => {
  afterEach(() => jest.restoreAllMocks());
  it('hydrates invite-link creator avatars in the paginated read model', async () => {
    jest.replaceProperty(process, 'env', { ...process.env, TELEGRAM_SYSTEM_BOT_PRODUCTION_TOKEN: '42:dummy' });
    const statsForLinks = jest.fn().mockResolvedValue(
      new Map([['link-1', { joined: 4, left: 1, unsubscribePercent: 25 }]]),
    );
    const attachInviteLinkHistories = jest.fn(
      async (_workspaceId: string, _channelId: string, links: unknown[]) =>
        links,
    );
    const prisma = {
      telegramInviteLink: { count: jest.fn().mockResolvedValue(1) },
      telegramUserAccountIntegration: {
        findMany: jest.fn().mockResolvedValue([
          {
            telegramUserId: '42',
            username: 'owner',
            firstName: 'Owner',
            photoUrl: 'https://cdn.test/owner.jpg',
          },
        ]),
      },
    };
    const service = new TelegramChannelReadModelsService(
      prisma as never,
      {} as never,
      { workspace: jest.fn().mockResolvedValue('workspace-1') } as never,
      {} as never,
      { attachInviteLinkHistories } as never,
      {} as never,
      {
        findInviteLinksWithRequestedCountFallback: jest.fn().mockResolvedValue([
          {
            id: 'link-1',
            creatorTelegramUserId: '42',
            creatorUsername: 'owner',
            creatorPhotoUrl: null,
          },
        ]),
      } as never,
      {
        findOne: jest.fn().mockResolvedValue({
          publicInviteLinkId: 'link-1',
          defaultInviteLinkId: 'link-1',
          botInviteLinkId: 'link-1',
          broadcastInviteLinkId: 'link-1',
          audienceTransferInviteLinkId: 'link-1',
        }),
      } as never,
      { statsForLinks } as never,
    );

    const result = await service.inviteLinks('user-1', 'channel-1');

    expect(attachInviteLinkHistories).toHaveBeenCalledWith(
      'workspace-1',
      'channel-1',
      [
        expect.objectContaining({
          creatorPhotoUrl: 'https://cdn.test/owner.jpg',
        }),
      ],
    );
    expect(result.items[0]).toEqual(
      expect.objectContaining({
        creatorPhotoUrl: 'https://cdn.test/owner.jpg',
        creatorIsSystemBot: true,
        isPublicForChannel: true,
        isDefaultForChannel: true,
        isDefaultForBot: true,
        isDefaultForBroadcast: true,
        isDefaultForAudienceTransfer: true,
        membership: { joined: 4, left: 1, unsubscribePercent: 25 },
      }),
    );
    expect(statsForLinks).toHaveBeenCalledTimes(1);
    expect(statsForLinks).toHaveBeenCalledWith('workspace-1', ['link-1']);
  });

  it('loads only the selected/default option without hydrating histories', async () => {
    jest.replaceProperty(process, 'env', { ...process.env, TELEGRAM_SYSTEM_BOT_PRODUCTION_TOKEN: '99:dummy' });
    const attachInviteLinkHistories = jest.fn();
    const findLinks = jest.fn().mockResolvedValue([
      {
        id: 'default-link',
        telegramChannelId: 'channel-1',
        creatorTelegramUserId: '42',
        creatorUsername: 'owner',
        creatorPhotoUrl: null,
      },
    ]);
    const service = new TelegramChannelReadModelsService(
      {
        telegramUserAccountIntegration: {
          findMany: jest.fn().mockResolvedValue([
            {
              telegramUserId: '42',
              username: 'owner',
              firstName: 'Owner',
              photoUrl: 'https://cdn.test/owner.jpg',
            },
          ]),
        },
      } as never,
      {} as never,
      { workspace: jest.fn().mockResolvedValue('workspace-1') } as never,
      {} as never,
      { attachInviteLinkHistories } as never,
      {} as never,
      {
        findInviteLinksWithRequestedCountFallback: findLinks,
      } as never,
      {
        findOne: jest.fn().mockResolvedValue({
          publicInviteLinkId: 'default-link',
          defaultInviteLinkId: 'default-link',
        }),
      } as never,
      {} as never,
    );

    const result = await service.inviteLinksForSelect('user-1', 'channel-1', {
      initial: true,
    });

    expect(findLinks).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            expect.objectContaining({
              workspaceId: 'workspace-1',
              telegramChannelId: 'channel-1',
            }),
            { id: { in: ['default-link'] } },
          ],
        },
      }),
    );
    expect(attachInviteLinkHistories).not.toHaveBeenCalled();
    expect(result).toEqual([
      expect.objectContaining({
        id: 'default-link',
        creatorPhotoUrl: 'https://cdn.test/owner.jpg',
        creatorIsSystemBot: false,
        isPublicForChannel: true,
        isDefaultForChannel: true,
      }),
    ]);
  });

  it('hydrates all saved purpose links in one initial select request', async () => {
    const findLinks = jest.fn().mockResolvedValue([]);
    const service = new TelegramChannelReadModelsService(
      {
        telegramUserAccountIntegration: {
          findMany: jest.fn().mockResolvedValue([]),
        },
      } as never,
      {} as never,
      { workspace: jest.fn().mockResolvedValue('workspace-1') } as never,
      {} as never,
      {} as never,
      {} as never,
      { findInviteLinksWithRequestedCountFallback: findLinks } as never,
      {
        findOne: jest.fn().mockResolvedValue({
          defaultInviteLinkId: 'default-link',
          botInviteLinkId: 'saved-bot-link',
          broadcastInviteLinkId: 'saved-broadcast-link',
          audienceTransferInviteLinkId: 'saved-transfer-link',
          folderDefaultInviteLinkIds: ['saved-folder-link'],
          mutualPromotionInviteLinkIds: ['saved-vp-link'],
        }),
      } as never,
      {} as never,
    );

    await service.inviteLinksForSelect('user-1', 'channel-1', {
      initial: true,
      selectedIds: ['vp-link', 'folder-link', 'bot-link'],
    });

    expect(findLinks).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            expect.objectContaining({
              workspaceId: 'workspace-1',
              telegramChannelId: 'channel-1',
            }),
            {
              id: {
                in: [
                  'vp-link',
                  'folder-link',
                  'bot-link',
                  'default-link',
                  'saved-bot-link',
                  'saved-broadcast-link',
                  'saved-transfer-link',
                  'saved-folder-link',
                  'saved-vp-link',
                ],
              },
            },
          ],
        },
      }),
    );
  });
});
