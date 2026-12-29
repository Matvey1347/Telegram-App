import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AdPlacementCollectionService } from './ad-placement-collection.service';

const messageDate = new Date('2026-12-10T12:00:00.000Z');

function setup(campaign: Record<string, unknown> | null = {}) {
  const prisma = {
    adCampaign: {
      findFirst: jest.fn().mockResolvedValue(
        campaign && {
          placementDate: new Date('2026-12-08T00:00:00.000Z'),
          createdAt: new Date('2026-12-09T00:00:00.000Z'),
          inviteLink: 'https://t.me/+AbC',
          telegramInviteLinkId: 'link',
          inviteLinks: [{ url: 'https://t.me/+Second' }],
          botInviteLinks: [],
          advertisingSource: { telegramUsername: '@Partner', url: null },
          advertisingChannels: [
            {
              advertisingSource: {
                telegramUsername: null,
                url: 'https://t.me/partner',
              },
            },
          ],
          ...campaign,
        },
      ),
    },
    telegramInviteLink: {
      findFirst: jest.fn().mockResolvedValue({ url: 't.me/joinchat/AbC' }),
      findMany: jest.fn().mockResolvedValue([{ url: 'https://t.me/+Plan' }]),
    },
    crossPromotionPlan: {
      findFirst: jest.fn().mockResolvedValue({
        scheduledAt: new Date('2026-12-08T10:00:00.000Z'),
        createdAt: new Date('2026-12-09T00:00:00.000Z'),
        targets: [{ inviteLinkId: 'l1' }, { inviteLinkId: 'l1' }],
        partnerTelegramUsername: '@Partner',
        advertiser: { telegramUsername: 'their_boss' },
        partnerChannelIds: ['old'],
      }),
    },
    telegramChannel: {
      findMany: jest
        .fn()
        .mockResolvedValue([{ username: null, telegramChatId: '555' }]),
    },
    telegramUserAccountIntegration: {
      findFirst: jest.fn().mockResolvedValue({ id: 'account' }),
    },
  };
  const mtproto = {
    findPlacementPosts: jest.fn(({ channels }: { channels: unknown[] }) =>
      Promise.resolve(
        channels.map((_, index) => ({
          status: index ? 'UNAVAILABLE' : 'CHECKED',
          channelTgId: index ? null : '-10042',
          matches: index ? [] : [{ messageId: 5, messageDate }],
        })),
      ),
    ),
  };
  const access = {
    accountCredentials: jest.fn(() => ({ apiId: '1' })),
  };
  const observations = { record: jest.fn(), refreshChannel: jest.fn() };
  const service = new AdPlacementCollectionService(
    prisma as never,
    mtproto as never,
    access as never,
    observations as never,
  );
  return { service, prisma, mtproto, observations };
}

describe('AdPlacementCollectionService', () => {
  it('reads each partner channel once and records the posts that carry the link', async () => {
    const { service, mtproto, observations, prisma } = setup();
    await expect(service.check('w', 'c')).resolves.toEqual({
      coverage: 'UNKNOWN',
      channels: [{ channel: 'Partner', status: 'CHECKED', found: 1 }],
    });
    expect(mtproto.findPlacementPosts).toHaveBeenCalledWith({
      apiId: '1',
      channels: [{ username: 'Partner' }],
      linkKeys: ['invite:AbC', 'invite:Second'],
      since: new Date('2026-12-07T00:00:00.000Z'),
    });
    expect(observations.record).toHaveBeenCalledWith('w', {
      adCampaignId: 'c',
      source: 'SEARCH',
      observedChannelTgId: '-10042',
      observedChannelTitle: null,
      observedChannelUsername: null,
      observedMessageId: 5,
      messageDate,
    });
    // Also for posts that were not read again: a dropped username must not
    // keep pointing at whoever takes it next.
    expect(observations.refreshChannel).toHaveBeenCalledWith('w', '-10042', {
      observedChannelTitle: null,
      observedChannelUsername: null,
    });
    expect(prisma.telegramInviteLink.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'link', workspaceId: 'w' } }),
    );
    expect(prisma.adCampaign.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'c', workspaceId: 'w' } }),
    );
  });

  it('adds channels named in the request, including a private one by its id', async () => {
    const { service } = setup();
    await expect(
      service.check('w', 'c', ['https://t.me/s/other', '-100555']),
    ).resolves.toMatchObject({
      channels: [
        { channel: 'other' },
        { channel: '-100555', status: 'UNAVAILABLE', found: 0 },
        { channel: 'Partner' },
      ],
    });
  });

  it('says which channels did not fit into one check', async () => {
    const { service } = setup();
    const requested = Array.from({ length: 20 }, (_, i) => `channel_${i}`);
    const { channels } = await service.check('w', 'c', requested);
    expect(channels).toHaveLength(21);
    expect(channels[20]).toEqual({
      channel: 'Partner',
      status: 'SKIPPED',
      found: 0,
    });
  });

  it.each([
    [
      { inviteLink: null, telegramInviteLinkId: null, inviteLinks: [] },
      'AD_PLACEMENT_LINK_MISSING',
    ],
    [
      { advertisingSource: null, advertisingChannels: [] },
      'AD_PLACEMENT_CHANNEL_MISSING',
    ],
  ])('calls Telegram for nothing when %p', async (campaign, code) => {
    const { service, mtproto } = setup(campaign);
    await expect(service.check('w', 'c')).rejects.toEqual(
      new BadRequestException(code),
    );
    expect(mtproto.findPlacementPosts).not.toHaveBeenCalled();
  });

  it('requires a connected Telegram account of the same workspace', async () => {
    const { service, prisma, mtproto } = setup();
    prisma.telegramUserAccountIntegration.findFirst.mockResolvedValue(null);
    await expect(service.check('w', 'c')).rejects.toEqual(
      new BadRequestException('AD_PLACEMENT_ACCOUNT_MISSING'),
    );
    expect(
      prisma.telegramUserAccountIntegration.findFirst,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          workspaceId: 'w',
          isActive: true,
          status: 'connected',
          sessionEncrypted: { not: null },
        },
      }),
    );
    expect(mtproto.findPlacementPosts).not.toHaveBeenCalled();
  });

  it('prefers a non-publishing account on an automatic run and reports a flood wait', async () => {
    const { service, prisma, mtproto } = setup();
    mtproto.findPlacementPosts.mockResolvedValue([
      { status: 'UNAVAILABLE', channelTgId: null, matches: [], flooded: true },
    ] as never);
    const onFlood = jest.fn();
    await service.check('w', 'c', [], { preferNonPublishing: true, onFlood });
    expect(
      prisma.telegramUserAccountIntegration.findFirst,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [
          { mtprotoPublishingEnabled: 'asc' },
          { isPreferredInviteLinkAccount: 'desc' },
          { createdAt: 'asc' },
        ],
      }),
    );
    expect(onFlood).toHaveBeenCalledTimes(1);
  });

  it('does not reveal or check a campaign of another workspace', async () => {
    const { service, mtproto } = setup(null);
    await expect(service.check('w', 'c')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(mtproto.findPlacementPosts).not.toHaveBeenCalled();
  });

  it('looks for the exchange links in the partner channels of a plan', async () => {
    const { service, prisma, mtproto, observations } = setup();
    await expect(service.checkPlan('w', 'p')).resolves.toMatchObject({
      channels: [
        { channel: 'Partner', status: 'CHECKED', found: 1 },
        { channel: 'their_boss' },
        { channel: '-100555' },
      ],
    });
    expect(prisma.crossPromotionPlan.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'p', workspaceId: 'w', kind: 'DIRECT_MUTUAL' },
      }),
    );
    expect(prisma.telegramInviteLink.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workspaceId: 'w', id: { in: ['l1', 'l1'] } },
      }),
    );
    expect(mtproto.findPlacementPosts).toHaveBeenCalledWith(
      expect.objectContaining({
        linkKeys: ['invite:Plan'],
        since: new Date('2026-12-07T10:00:00.000Z'),
      }),
    );
    expect(observations.record).toHaveBeenCalledWith(
      'w',
      expect.objectContaining({ crossPromotionPlanId: 'p', source: 'SEARCH' }),
    );
  });

  it('finds and saves posts in the partner channels of both placement formats', async () => {
    const { service, prisma, observations, mtproto } = setup();
    const workspaceChannels = [
      { id: 'side-a', username: 'side_alpha', telegramChatId: null },
      { id: 'side-b', username: null, telegramChatId: '777' },
    ];
    prisma.telegramChannel.findMany.mockImplementation(
      ({ where }: { where: { id: { in: string[] } } }) =>
        Promise.resolve(
          workspaceChannels.filter((row) => where.id.in.includes(row.id)),
        ),
    );
    prisma.crossPromotionPlan.findFirst.mockResolvedValue({
      scheduledAt: new Date('2026-12-08T10:00:00.000Z'),
      createdAt: new Date('2026-12-09T00:00:00.000Z'),
      targets: [{ inviteLinkId: 'l1' }],
      partnerTelegramUsername: null,
      advertiser: null,
      partnerChannelIds: [],
      publicationPost: {
        partnerPlacements: [{ telegramChannelId: 'side-a' }],
        partnerPublications: [
          { placements: [{ telegramChannelId: 'side-b' }] },
        ],
      },
    });
    mtproto.findPlacementPosts.mockImplementation(({ channels }) =>
      Promise.resolve(
        channels.map((_, index) => ({
          status: 'CHECKED',
          channelTgId: `-100${index + 1}`,
          matches: [{ messageId: index + 10, messageDate }],
        })),
      ),
    );
    await expect(service.checkPlan('w', 'p')).resolves.toMatchObject({
      channels: [
        { channel: 'side_alpha', status: 'CHECKED', found: 1 },
        { channel: '-100777', status: 'CHECKED', found: 1 },
      ],
    });
    expect(
      observations.record.mock.calls.map(([, row]) => [
        row.crossPromotionPlanId,
        row.observedChannelTgId,
        row.observedMessageId,
      ]),
    ).toEqual([
      ['p', '-1001', 10],
      ['p', '-1002', 11],
    ]);
  });
});
