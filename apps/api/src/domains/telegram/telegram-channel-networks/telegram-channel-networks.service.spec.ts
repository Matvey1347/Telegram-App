import { ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  SYSTEM_ALL_NETWORK_ID,
  TelegramChannelNetworksService,
} from './telegram-channel-networks.service';

function harness() {
  const tx = {
    telegramChannelNetwork: {
      update: jest.fn().mockResolvedValue({}),
      delete: jest.fn().mockResolvedValue({}),
    },
    workspace: { updateMany: jest.fn() },
    telegramChannelNetworkMember: {
      deleteMany: jest.fn(),
      createMany: jest.fn(),
    },
  };
  const prisma = {
    icon: { findFirst: jest.fn() },
    workspace: {
      findUnique: jest.fn().mockResolvedValue({
        systemNetworkExcludedChannelIds: [],
        primaryCurrency: 'USD',
      }),
      update: jest.fn(),
    },
    telegramChannel: { findMany: jest.fn().mockResolvedValue([]) },
    telegramChannelNetwork: {
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    $transaction: jest.fn(
      async (action: Array<unknown> | ((client: typeof tx) => unknown)) =>
        Array.isArray(action) ? Promise.all(action) : action(tx),
    ),
  };
  const preparedBuild = jest.fn().mockResolvedValue(new Map());
  const financialRead = {
    buildChannelFinancialSummaryPreview: jest.fn().mockResolvedValue(new Map()),
    prepareChannelFinancialSummaryPreview: jest
      .fn()
      .mockResolvedValue({ build: preparedBuild }),
  };
  const traffic = {
    summariesForChannels: jest.fn().mockResolvedValue(new Map()),
    detailForChannels: jest.fn(),
  };
  const audienceTrendRead = {
    summariesForChannels: jest.fn().mockResolvedValue(new Map()),
  };
  const networkPerformanceHistory = { history: jest.fn() };
  const service = new TelegramChannelNetworksService(
    prisma as never,
    {
      resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('workspace-1'),
    } as never,
    financialRead as never,
    audienceTrendRead as never,
    traffic as never,
    networkPerformanceHistory as never,
  );
  return {
    service,
    prisma,
    tx,
    financialRead,
    preparedBuild,
    traffic,
    audienceTrendRead,
    networkPerformanceHistory,
  };
}

describe('TelegramChannelNetworksService icons', () => {
  it('builds one aggregate traffic detail for a network instead of reading each member separately', async () => {
    const test = harness();
    test.prisma.telegramChannelNetwork.findFirst.mockResolvedValue({
      channels: [
        { telegramChannelId: 'channel-a' },
        { telegramChannelId: 'channel-b' },
      ],
    });
    test.traffic.detailForChannels.mockResolvedValue({
      channelId: 'network-1',
    });

    await expect(
      test.service.trafficAttribution('user-1', 'network-1'),
    ).resolves.toEqual({
      channelId: 'network-1',
    });

    expect(test.traffic.detailForChannels).toHaveBeenCalledWith(
      'workspace-1',
      ['channel-a', 'channel-b'],
      'network-1',
      expect.objectContaining({ windowDays: 30, now: expect.any(Date) }),
    );
  });

  it('stores a workspace-visible icon and returns its resolved presentation', async () => {
    const test = harness();
    test.prisma.telegramChannelNetwork.findFirst.mockResolvedValue({
      id: 'network-1',
    });
    test.prisma.icon.findFirst.mockResolvedValue({ id: 'icon-1' });
    jest.spyOn(test.service, 'getById').mockResolvedValue({
      id: 'network-1',
      iconId: 'icon-1',
      iconPresentation: { type: 'unicode', value: '🛰️' },
    } as never);

    await expect(
      test.service.update('user-1', 'network-1', { iconId: 'icon-1' }),
    ).resolves.toMatchObject({
      iconId: 'icon-1',
      iconPresentation: { type: 'unicode', value: '🛰️' },
    });

    expect(test.prisma.icon.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'icon-1',
        OR: [{ workspaceId: 'workspace-1' }, { workspaceId: null }],
      },
      select: { id: true },
    });
    expect(test.tx.telegramChannelNetwork.update).toHaveBeenCalledWith({
      where: { id: 'network-1', workspaceId: 'workspace-1' },
      data: expect.objectContaining({ iconId: 'icon-1' }),
    });
  });

  it('rejects an icon that is not visible to the selected workspace', async () => {
    const test = harness();
    test.prisma.telegramChannelNetwork.findFirst.mockResolvedValue({
      id: 'network-1',
    });
    test.prisma.icon.findFirst.mockResolvedValue(null);

    await expect(
      test.service.update('user-1', 'network-1', {
        iconId: 'other-workspace-icon',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(test.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('maps stored icon data into iconPresentation without frontend joins', async () => {
    const test = harness();
    const result = await (
      test.service as unknown as {
        enrichNetwork: (network: unknown) => Promise<Record<string, unknown>>;
      }
    ).enrichNetwork({
      id: 'network-1',
      name: 'Network',
      description: null,
      iconId: 'icon-1',
      icon: {
        id: 'icon-1',
        type: 'emoji',
        name: 'Satellite',
        emoji: '🛰️',
        imageUrl: null,
      },
      channels: [],
    });

    expect(result).toMatchObject({
      iconId: 'icon-1',
      iconPresentation: { type: 'unicode', value: '🛰️' },
    });
    expect(
      test.financialRead.buildChannelFinancialSummaryPreview,
    ).toHaveBeenCalledWith(undefined, [], { targetCurrency: 'USD' });
  });

  it('normalizes a custom network to the currency used by most channels', async () => {
    const test = harness();
    const finance = {
      currency: 'UAH',
      totalAdSpend: 0,
      campaignsCount: 0,
      totalJoinedSubscribers: 0,
      totalPendingSubscribers: 0,
      totalAttributedSubscribers: 0,
      paidActiveSubscribersEstimate: null,
      avgCpa: null,
      activeCpa: null,
      kpiStatus: 'unknown',
      kpiLabel: '-',
      assetEconomics: null,
    };
    test.financialRead.buildChannelFinancialSummaryPreview.mockResolvedValue(
      new Map([
        ['channel-1', finance],
        ['channel-2', finance],
        ['channel-3', finance],
      ]),
    );
    const channel = (id: string, kpiCurrency: string) => ({
      telegramChannel: {
        id,
        title: id,
        username: null,
        photoUrl: null,
        currentSubscribersCount: 0,
        pendingJoinRequestsCount: 0,
        activeSubscribersWindow: 5,
        audienceSnapshots: [],
        kpiCurrency,
      },
    });
    await (
      test.service as unknown as {
        enrichNetwork: (network: unknown) => Promise<Record<string, unknown>>;
      }
    ).enrichNetwork({
      id: 'network-1',
      workspaceId: 'workspace-1',
      name: 'UAH network',
      description: null,
      iconId: null,
      icon: null,
      channels: [
        channel('channel-1', 'UAH'),
        channel('channel-2', 'USD'),
        channel('channel-3', 'UAH'),
      ],
    });

    expect(
      test.financialRead.buildChannelFinancialSummaryPreview,
    ).toHaveBeenCalledWith('workspace-1', expect.any(Array), {
      targetCurrency: 'UAH',
    });
  });
});

describe('TelegramChannelNetworksService system All network', () => {
  it('omits the empty system network from paginated workspace results', async () => {
    const test = harness();

    const result = await test.service.list('user-1', {
      page: 1,
      pageSize: 10,
    });

    expect(result.items).toHaveLength(0);
    expect(result.pagination).toMatchObject({
      totalItems: 0,
      totalPages: 0,
      hasNextPage: false,
    });
    expect(test.prisma.telegramChannelNetwork.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ workspaceId: 'workspace-1' }),
        skip: 0,
        take: 9,
      }),
    );
    expect(test.prisma.telegramChannelNetwork.count).toHaveBeenCalledWith({
      where: expect.objectContaining({ workspaceId: 'workspace-1' }),
    });
    expect(test.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('returns every own channel with meaningful statistics and the Telegram logo', async () => {
    const test = harness();
    const included = {
      id: 'channel-1',
      title: 'Included',
      username: 'included',
      photoUrl: null,
      currentSubscribersCount: 100,
      pendingJoinRequestsCount: 302,
      kpiCurrency: 'UAH',
      audienceSnapshots: [
        {
          subscribersCount: 100,
          activeSubscribersEstimate: 25,
          viewRate: 25,
          postsWindow: 2,
        },
      ],
    };
    const empty = {
      id: 'channel-2',
      title: 'Empty',
      username: null,
      photoUrl: null,
      currentSubscribersCount: null,
      kpiCurrency: 'UAH',
      audienceSnapshots: [],
    };
    test.prisma.telegramChannel.findMany.mockResolvedValue([included, empty]);
    test.financialRead.buildChannelFinancialSummaryPreview.mockResolvedValue(
      new Map([
        [
          'channel-1',
          {
            currency: 'UAH',
            totalAdSpend: 100,
            campaignsCount: 1,
            totalJoinedSubscribers: 5,
            totalPendingSubscribers: 5,
            totalAttributedSubscribers: 10,
            paidActiveSubscribersEstimate: 10,
            avgCpa: 10,
            activeCpa: 10,
            kpiStatus: 'good',
            kpiLabel: 'Good',
          },
        ],
        [
          'channel-2',
          {
            currency: 'UAH',
            totalAdSpend: 0,
            campaignsCount: 0,
            totalJoinedSubscribers: 0,
            totalPendingSubscribers: 0,
            totalAttributedSubscribers: 0,
            paidActiveSubscribersEstimate: null,
            avgCpa: null,
            activeCpa: null,
            kpiStatus: 'unknown',
            kpiLabel: '-',
          },
        ],
      ]),
    );

    const result = await test.service.getById('user-1', SYSTEM_ALL_NETWORK_ID);

    expect(
      test.financialRead.buildChannelFinancialSummaryPreview,
    ).toHaveBeenCalledWith('workspace-1', expect.any(Array), {
      targetCurrency: 'UAH',
    });

    expect(result).toMatchObject({
      id: SYSTEM_ALL_NETWORK_ID,
      name: 'All',
      isSystem: true,
      canEdit: true,
      canDelete: false,
      iconPresentation: {
        type: 'image',
        url: 'https://telegram.org/img/t_logo.png',
      },
      channels: [{ id: 'channel-1', title: 'Included' }],
      summary: {
        channelsCount: 1,
        totalAttributedSubscribers: 10,
        pendingJoinRequestsCount: 302,
      },
    });
    expect(result.channelSummaries).toHaveLength(1);
    expect(test.prisma.telegramChannel.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          workspaceId: 'workspace-1',
          id: { notIn: [] },
          isActive: true,
          archivedAt: null,
          adminLinks: { some: {} },
        },
      }),
    );
  });

  it('stores workspace-scoped channel exclusions for the system network', async () => {
    const test = harness();
    test.prisma.telegramChannel.findMany
      .mockResolvedValueOnce([{ id: 'test-channel' }])
      .mockResolvedValueOnce([]);
    test.prisma.workspace.findUnique.mockResolvedValue({
      systemNetworkExcludedChannelIds: ['test-channel'],
    });

    const result = await test.service.update('user-1', SYSTEM_ALL_NETWORK_ID, {
      excludedTelegramChannelIds: ['test-channel'],
    });

    expect(test.prisma.workspace.update).toHaveBeenCalledWith({
      where: { id: 'workspace-1' },
      data: { systemNetworkExcludedChannelIds: ['test-channel'] },
    });
    expect(result.excludedTelegramChannelIds).toEqual(['test-channel']);
  });

  it('sets one workspace default and clears only the network being deselected or deleted', async () => {
    const test = harness();
    test.prisma.telegramChannelNetwork.findFirst.mockResolvedValue({
      id: 'network-1',
      workspaceId: 'workspace-1',
      channels: [],
    });

    await test.service.update('user-1', 'network-1', { isDefaultForVp: true });
    await test.service.update('user-1', 'network-1', { isDefaultForVp: false });
    await test.service.remove('user-1', 'network-1');

    expect(test.tx.workspace.updateMany).toHaveBeenNthCalledWith(1, {
      where: { id: 'workspace-1' },
      data: { defaultVpNetworkId: 'network-1' },
    });
    const clear = {
      where: { id: 'workspace-1', defaultVpNetworkId: 'network-1' },
      data: { defaultVpNetworkId: null },
    };
    expect(test.tx.workspace.updateMany).toHaveBeenNthCalledWith(2, clear);
    expect(test.tx.workspace.updateMany).toHaveBeenNthCalledWith(3, clear);
    expect(test.tx.workspace.updateMany).toHaveBeenNthCalledWith(4, {
      where: { id: 'workspace-1', defaultLeadsNetworkId: 'network-1' },
      data: { defaultLeadsNetworkId: null },
    });
  });

  it('keeps the lead-deal default apart from the mutual promotion one', async () => {
    const test = harness();
    test.prisma.telegramChannelNetwork.findFirst.mockResolvedValue({
      id: 'network-1',
      workspaceId: 'workspace-1',
      channels: [],
    });

    await test.service.update('user-1', 'network-1', {
      isDefaultForLeads: true,
    });

    expect(test.tx.workspace.updateMany).toHaveBeenCalledTimes(1);
    expect(test.tx.workspace.updateMany).toHaveBeenCalledWith({
      where: { id: 'workspace-1' },
      data: { defaultLeadsNetworkId: 'network-1' },
    });
  });

  it('still rejects deleting the system network', async () => {
    const test = harness();
    await expect(
      test.service.remove('user-1', SYSTEM_ALL_NETWORK_ID),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('reserves the All name for the system network', async () => {
    const test = harness();

    await expect(
      test.service.create('user-1', {
        name: ' all ',
        telegramChannelIds: ['channel-1', 'channel-2'],
      }),
    ).rejects.toThrow('All is reserved for the system network');
  });
});

describe('TelegramChannelNetworksService financial source batching', () => {
  const channel = (
    id: string,
    subscribers: number,
    kpiCurrency = 'USD',
    archivedAt: Date | null = null,
  ) => ({
    id,
    title: id,
    username: null,
    photoUrl: null,
    currentSubscribersCount: subscribers,
    pendingJoinRequestsCount: 0,
    activeSubscribersWindow: 5,
    kpiCurrency,
    archivedAt,
    audienceSnapshots: [],
  });

  const finance = (currency: string) => ({
    currency,
    totalAdSpend: 0,
    campaignsCount: 0,
    totalJoinedSubscribers: 0,
    totalPendingSubscribers: 0,
    totalAttributedSubscribers: 0,
    paidActiveSubscribersEstimate: null,
    avgCpa: null,
    activeCpa: null,
    kpiStatus: 'unknown',
    kpiLabel: '-',
    assetEconomics: {
      currency,
      invested: 0,
      purchasePrice: null,
      revenue: 0,
      adSpend: 0,
      adsSold: 0,
      conversionUnavailable: false,
      formatPricing: null,
    },
  });

  it('loads overlapping system/custom sources once while preserving archived membership and each network currency', async () => {
    const test = harness();
    const active = channel('active-usd', 10, 'USD');
    const archivedOne = channel(
      'archived-uah-1',
      20,
      'UAH',
      new Date('2026-01-01T00:00:00.000Z'),
    );
    const archivedTwo = channel(
      'archived-uah-2',
      30,
      'UAH',
      new Date('2026-01-02T00:00:00.000Z'),
    );
    test.prisma.telegramChannel.findMany.mockResolvedValue([active]);
    test.prisma.telegramChannelNetwork.findMany.mockResolvedValue([
      {
        id: 'custom-network',
        workspaceId: 'workspace-1',
        name: 'Custom',
        channels: [active, archivedOne, archivedTwo].map((telegramChannel) => ({
          telegramChannel,
        })),
      },
    ]);
    test.prisma.telegramChannelNetwork.count.mockResolvedValue(1);
    test.preparedBuild.mockImplementation(
      async (
        channels: Array<{ id: string }>,
        options: { targetCurrency: string },
      ) =>
        new Map(
          channels.map((item) => [item.id, finance(options.targetCurrency)]),
        ),
    );

    const result = await test.service.list('user-1', {
      page: 1,
      pageSize: 10,
    });

    expect(
      test.financialRead.prepareChannelFinancialSummaryPreview,
    ).toHaveBeenCalledTimes(1);
    expect(
      test.financialRead.prepareChannelFinancialSummaryPreview,
    ).toHaveBeenCalledWith(
      'workspace-1',
      expect.arrayContaining([
        expect.objectContaining({ id: 'active-usd' }),
        expect.objectContaining({ id: 'archived-uah-1' }),
        expect.objectContaining({ id: 'archived-uah-2' }),
      ]),
    );
    expect(
      test.financialRead.buildChannelFinancialSummaryPreview,
    ).not.toHaveBeenCalled();
    expect(test.preparedBuild.mock.calls.map((call) => call[1])).toEqual(
      expect.arrayContaining([
        { targetCurrency: 'USD' },
        { targetCurrency: 'UAH' },
      ]),
    );
    expect(result.items[0]).toMatchObject({
      id: SYSTEM_ALL_NETWORK_ID,
      channels: [{ id: 'active-usd' }],
      summary: { channelsCount: 1, totalSubscribers: 10 },
    });
    expect(result.items[0]).not.toHaveProperty('channelSummaries');
    expect(result.items[1]).toMatchObject({
      id: 'custom-network',
      channels: [
        { id: 'active-usd' },
        { id: 'archived-uah-1' },
        { id: 'archived-uah-2' },
      ],
      summary: { channelsCount: 3, totalSubscribers: 60 },
    });
    expect(result.items[1]).not.toHaveProperty('channelSummaries');
    expect(test.prisma.telegramChannelNetwork.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ workspaceId: 'workspace-1' }),
      }),
    );
  });

  it('keeps the financial source load constant for 100 overlapping networks', async () => {
    const test = harness();
    const sharedChannels = [channel('shared-1', 10), channel('shared-2', 20)];
    test.prisma.telegramChannelNetwork.findMany.mockResolvedValue(
      Array.from({ length: 100 }, (_, index) => ({
        id: `network-${index}`,
        workspaceId: 'workspace-1',
        name: `Network ${index}`,
        channels: sharedChannels.map((telegramChannel) => ({
          telegramChannel,
        })),
      })),
    );
    test.prisma.telegramChannelNetwork.count.mockResolvedValue(100);
    test.preparedBuild.mockImplementation(
      async (
        channels: Array<{ id: string }>,
        options: { targetCurrency: string },
      ) =>
        new Map(
          channels.map((item) => [item.id, finance(options.targetCurrency)]),
        ),
    );

    const result = await test.service.list('user-1', {
      page: 2,
      pageSize: 100,
    });

    expect(result.items).toHaveLength(100);
    expect(result.items[99].summary).toMatchObject({
      channelsCount: 2,
      totalSubscribers: 30,
    });
    expect(
      test.financialRead.prepareChannelFinancialSummaryPreview,
    ).toHaveBeenCalledTimes(1);
    const preparedChannels =
      test.financialRead.prepareChannelFinancialSummaryPreview.mock.calls[0][1];
    expect(preparedChannels.map((item: { id: string }) => item.id)).toEqual([
      'shared-1',
      'shared-2',
    ]);
    expect(test.preparedBuild).toHaveBeenCalledTimes(100);
    expect(
      test.financialRead.buildChannelFinancialSummaryPreview,
    ).not.toHaveBeenCalled();
  });

  it('starts financial preparation and audience trends concurrently', async () => {
    const test = harness();
    let releasePreparation!: (
      value: { build: typeof test.preparedBuild },
    ) => void;
    let preparationStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      preparationStarted = resolve;
    });
    test.financialRead.prepareChannelFinancialSummaryPreview.mockImplementation(
      () => {
        preparationStarted();
        return new Promise((resolve) => {
          releasePreparation = resolve;
        }) as never;
      },
    );

    const result = test.service.list('user-1', { page: 1, pageSize: 10 });
    await started;

    expect(test.audienceTrendRead.summariesForChannels).toHaveBeenCalledWith(
      'workspace-1',
      [],
      30,
      expect.any(Date),
    );
    releasePreparation({ build: test.preparedBuild });
    await expect(result).resolves.toMatchObject({ items: [] });
  });
});
