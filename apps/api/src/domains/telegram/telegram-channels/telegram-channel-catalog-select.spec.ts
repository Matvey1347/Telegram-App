/* eslint-disable @typescript-eslint/no-unsafe-assignment -- focused Prisma read double and Jest matcher assertions */
import { TelegramChannelCatalogListService } from './telegram-channel-catalog-list.service';
import { TelegramChannelCatalogService } from './telegram-channel-catalog.service';
import sharp from 'sharp';

describe('TelegramChannelCatalogListService.selectOptions', () => {
  it('sends a compact publishing source avatar without changing posting rights', async () => {
    const bytes = await sharp({
      create: { width: 256, height: 256, channels: 3, background: '#186542' },
    })
      .png()
      .toBuffer();
    const avatarUrl = `data:image/png;base64,${bytes.toString('base64')}`;
    const capabilities = {
      source: {
        sourceId: 's1',
        sourceType: 'BOT',
        displayName: 'Bot',
        avatarUrl,
        isPremium: false,
      },
      captionLengthMax: 1024,
      messageLengthMax: 4096,
      maxUploadFileSizeMb: null,
      supportsCustomEmoji: false,
      canPublishInlineButtons: true,
      checkedAt: null,
      isFallback: false,
    };
    const service = new TelegramChannelCatalogListService(
      {
        telegramChannel: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'c1',
              title: 'Channel',
              adminLinks: [],
              presentationIcon: null,
            },
          ]),
        },
      } as never,
      {
        publishingCapabilitiesForChannels: jest
          .fn()
          .mockResolvedValue(new Map([['c1', capabilities]])),
      } as never,
      { workspace: jest.fn().mockResolvedValue('w1') } as never,
      {
        timePostsByChannelIds: jest.fn().mockResolvedValue(new Map()),
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const [row] = await service.selectOptions('user-1', { owned: true });
    expect(row.canPostMessages).toBe(true);
    expect(row.publishingCapabilities.canPublishInlineButtons).toBe(true);
    expect(row.publishingCapabilities.source?.avatarUrl).toMatch(
      /^data:image\/webp;base64,/,
    );
    expect(row.publishingCapabilities.source?.avatarUrl?.length).toBeLessThan(
      avatarUrl.length,
    );
    capabilities.source.avatarUrl = 'data:image/gif;base64,abc';
    const [unsupported] = await service.selectOptions('user-1', {
      owned: true,
    });
    expect(unsupported.publishingCapabilities.source?.avatarUrl).toBe(
      capabilities.source.avatarUrl,
    );
  });
  it('returns every active channel in one compact owned-channel query', async () => {
    const prisma = {
      telegramChannel: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'channel-1',
            title: 'Owned channel',
            username: 'owned',
            telegramChatId: '1',
            photoUrl: 'https://cdn.example/channel-1.jpg',
            presentationIcon: {
              id: 'icon-1',
              type: 'emoji',
              emoji: '🗞️',
              imageUrl: null,
            },
            currentSubscribersCount: 100,
            isActive: true,
            isTest: true,
            adminLinks: [
              {
                id: 'admin-1',
                telegramUserAccountIntegrationId: 'account-1',
              },
            ],
          },
        ]),
      },
    };
    const sourceAccess = {
      publishingCapabilitiesForChannels: jest.fn().mockResolvedValue(new Map()),
    };
    const schemaCompatibility = {
      timePostsByChannelIds: jest.fn().mockResolvedValue(new Map()),
    };
    const service = new TelegramChannelCatalogListService(
      prisma as never,
      sourceAccess as never,
      { workspace: jest.fn().mockResolvedValue('workspace-1') } as never,
      schemaCompatibility as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const result = await service.selectOptions('user-1', { owned: true });

    expect(prisma.telegramChannel.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: 'workspace-1',
          archivedAt: null,
          adminLinks: { some: {} },
        }),
        select: expect.objectContaining({
          currentSubscribersCount: true,
          isTest: true,
          presentationIcon: true,
          adminLinks: {
            select: { id: true, telegramUserAccountIntegrationId: true },
          },
        }),
      }),
    );
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      isTest: true,
      presentationIconPresentation: { type: 'unicode', value: '🗞️' },
      avatarPresentation: {
        type: 'image',
        id: 'channel-1',
        url: 'https://cdn.example/channel-1.jpg',
        name: 'Owned channel',
      },
    });
    expect(result[0]).not.toHaveProperty('presentationIcon');
  });

  it('returns test channels too, even for a stale includeTest request', async () => {
    const prisma = {
      telegramChannel: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new TelegramChannelCatalogListService(
      prisma as never,
      {
        publishingCapabilitiesForChannels: jest
          .fn()
          .mockResolvedValue(new Map()),
      } as never,
      { workspace: jest.fn().mockResolvedValue('workspace-1') } as never,
      {
        timePostsByChannelIds: jest.fn().mockResolvedValue(new Map()),
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await service.selectOptions('user-1', { includeTest: true });
    await service.selectOptions('user-1', {});

    for (const [{ where }] of prisma.telegramChannel.findMany.mock.calls) {
      expect(where).toMatchObject({
        workspaceId: 'workspace-1',
        archivedAt: null,
      });
      expect(where).not.toHaveProperty('isTest');
    }
  });
});

describe('TelegramChannelCatalogListService.findAll', () => {
  it.each([
    [false, null],
    [true, 0],
  ])('reads request count (verified=%s)', async (verified, requests) => {
    const prisma = {
      telegramChannel: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'channel-1',
            title: 'Scheduled channel',
            currentSubscribersCount: 100,
            activeSubscribersWindow: 10,
            pendingJoinRequestsCount: 0,
            pendingJoinRequestsVerified: verified,
            adminLinks: [],
            sourceAccesses: [],
            syncIncludeChannelStats: true,
            autoSyncEnabled: true,
            syncSourceStates: [
              {
                source: 'syncIncludeChannelStats',
                status: 'success',
                lastAttemptAt: new Date('2020-01-01T00:00:00Z'),
                lastSuccessAt: new Date('2020-01-01T00:00:00Z'),
                lastErrorCode: null,
              },
            ],
            statsSnapshots: [],
            audienceSnapshots: [],
            adAnalyses: [],
            _count: { adAnalyses: 0 },
            presentationIcon: null,
            publicationScheduleAssignment: { id: 'assignment-1' },
          },
        ]),
        count: jest.fn().mockResolvedValue(1),
      },
    };
    const service = new TelegramChannelCatalogListService(
      prisma as never,
      {} as never,
      { workspace: jest.fn().mockResolvedValue('workspace-1') } as never,
      {
        timePostsByChannelIds: jest.fn().mockResolvedValue(new Map()),
        isMissingTelegramChannelSyncScopeColumn: jest
          .fn()
          .mockReturnValue(false),
      } as never,
      {
        buildChannelFinancialSummaryPreview: jest
          .fn()
          .mockResolvedValue(new Map()),
      } as never,
      { summariesForChannels: jest.fn().mockResolvedValue(new Map()) } as never,
      { summariesForChannels: jest.fn().mockResolvedValue(new Map()) } as never,
      { summariesForChannels: jest.fn().mockResolvedValue(new Map()) } as never,
      { productionUsername: null } as never,
    );

    const result = await service.findAll('user-1');

    expect(prisma.telegramChannel.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          publicationScheduleAssignment: { select: { id: true } },
        }),
      }),
    );
    expect(
      (result.items[0] as { preview: { hasPublicationSchedule: boolean } })
        ?.preview.hasPublicationSchedule,
    ).toBe(true);
    expect(result.items[0]).toHaveProperty(
      'preview.bookingSchedule.pendingJoinRequests',
      requests,
    );
    expect(result.items[0]).not.toHaveProperty('publicationScheduleAssignment');
    expect(result.items[0]).toMatchObject({
      sourceHealth: {
        syncIncludeChannelStats: { status: 'stale', isStale: true },
      },
    });
  });

  it('lists channels with a leftover test flag in Active and has no For Test counter', async () => {
    const prisma = {
      telegramChannel: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'old-flagged',
            title: 'Old flagged',
            isTest: true,
            currentSubscribersCount: 10,
            activeSubscribersWindow: 1,
            pendingJoinRequestsCount: 0,
            pendingJoinRequestsVerified: false,
            adminLinks: [],
            sourceAccesses: [],
            audienceSnapshots: [],
            adAnalyses: [],
            _count: { adAnalyses: 0 },
            presentationIcon: null,
            publicationScheduleAssignment: null,
          },
        ]),
        count: jest.fn().mockResolvedValue(2),
      },
    };
    const service = new TelegramChannelCatalogListService(
      prisma as never,
      {} as never,
      { workspace: jest.fn().mockResolvedValue('workspace-1') } as never,
      {
        timePostsByChannelIds: jest.fn().mockResolvedValue(new Map()),
        isMissingTelegramChannelSyncScopeColumn: jest
          .fn()
          .mockReturnValue(false),
      } as never,
      {
        buildChannelFinancialSummaryPreview: jest
          .fn()
          .mockResolvedValue(new Map()),
      } as never,
      { summariesForChannels: jest.fn().mockResolvedValue(new Map()) } as never,
      { summariesForChannels: jest.fn().mockResolvedValue(new Map()) } as never,
      { summariesForChannels: jest.fn().mockResolvedValue(new Map()) } as never,
      { productionUsername: null } as never,
    );

    // The retired `test` query flag must not switch the list to a test view.
    const result = await service.findAll('user-1', { test: true } as never);

    expect(result.items.map((item) => item.id)).toEqual(['old-flagged']);
    expect(result.counts).toEqual({ active: 2, archived: 2 });
    const wheres = [
      ...prisma.telegramChannel.findMany.mock.calls,
      ...prisma.telegramChannel.count.mock.calls,
    ].map(([{ where }]) => where);
    expect(wheres).toHaveLength(4);
    for (const where of wheres) expect(where).not.toHaveProperty('isTest');
  });
});

it('returns source health on the existing settings source response', async () => {
  const prisma = {
    telegramChannel: {
      findFirst: jest.fn().mockResolvedValue({
        syncSourceStates: [
          {
            source: 'syncIncludeChannelStats',
            status: 'error',
            lastAttemptAt: new Date('2026-12-20'),
            lastSuccessAt: null,
            lastErrorCode: 'CHANNEL_STATS_FAILED',
          },
        ],
        statsSnapshots: [],
        audienceSnapshots: [],
      }),
    },
  };
  const service = new TelegramChannelCatalogService(
    prisma as never,
    { analyticsSources: jest.fn().mockResolvedValue({ sources: [] }) } as never,
    { workspace: jest.fn().mockResolvedValue('workspace-1') } as never,
    {} as never,
    {} as never,
  );
  service.findOne = jest.fn().mockResolvedValue({
    id: 'channel-1',
    autoSyncEnabled: true,
    syncIncludeChannelStats: true,
  });
  const result = await service.analyticsSources('user-1', 'channel-1');
  expect(result).toMatchObject({
    sources: [],
    sourceHealth: {
      syncIncludeChannelStats: {
        status: 'error',
        errorCode: 'CHANNEL_STATS_FAILED',
        lastSuccessAt: null,
      },
    },
  });
  expect(prisma.telegramChannel.findFirst).toHaveBeenCalledWith(
    expect.objectContaining({
      where: { id: 'channel-1', workspaceId: 'workspace-1' },
    }),
  );
});
