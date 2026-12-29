import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  Prisma,
  TelegramAdPlacementStatus,
  TelegramAdPricingMode,
  TelegramAdSaleOrigin,
  TelegramAdSalePaymentStatus,
  TelegramAdSaleStatus,
  TelegramAdvertiserLifecycleStage,
  TelegramAdvertiserStatus,
  TelegramCrmContactStage,
  TelegramAdvertiserTaskPriority,
  TelegramAdvertiserTaskStatus,
  TelegramManagedPostStatus,
  TransactionType,
} from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  CreateTelegramAdSaleDto,
  TelegramAdAlertsQueryDto,
  TelegramAdAnalyticsQueryDto,
  TelegramAdAnalyticsSeriesQueryDto,
} from './dto';
import { TelegramAdSalesService } from './telegram-ad-sales.service';
import { TelegramAdSalesAnalyticsController } from './telegram-ad-sales-analytics.controller';
import { scheduledTaskWakeNotifier } from '../../../common/scheduled-task-wake-notifier';

const decimal = (value: number | string) => new Prisma.Decimal(value);

type PricingSourceFixtureRow = {
  id: string;
  telegramChannelId: string;
  postDate: Date;
  viewsCount: number | null;
  manualOwnViews: number;
  excludeFromAnalytics: boolean;
  adPlacementLinked: boolean;
  metricSnapshotId: string | null;
  metricSnapshotViewsCount: number | null;
  metricSnapshotCollectedAt: Date | null;
};

function pricingSourceRows(
  posts: Array<{
    id: string;
    telegramChannelId: string;
    postDate: Date;
    viewsCount: number | null;
    manualOwnViews?: number | null;
    excludeFromAnalytics: boolean;
    adSalePlacements: Array<{ id: string }>;
    metricSnapshots: Array<{ viewsCount: number | null; collectedAt: Date }>;
  }>,
): PricingSourceFixtureRow[] {
  return posts.flatMap<PricingSourceFixtureRow>((post) => {
    const base = {
      id: post.id,
      telegramChannelId: post.telegramChannelId,
      postDate: post.postDate,
      viewsCount: post.viewsCount,
      manualOwnViews: post.manualOwnViews ?? 0,
      excludeFromAnalytics: post.excludeFromAnalytics,
      adPlacementLinked: post.adSalePlacements.length > 0,
    };
    return post.metricSnapshots.length
      ? post.metricSnapshots.map((snapshot, index) => ({
          ...base,
          metricSnapshotId: `${post.id}-snapshot-${index + 1}`,
          metricSnapshotViewsCount: snapshot.viewsCount,
          metricSnapshotCollectedAt: snapshot.collectedAt,
        }))
      : [
          {
            ...base,
            metricSnapshotId: null,
            metricSnapshotViewsCount: null,
            metricSnapshotCollectedAt: null,
          },
        ];
  });
}

/** The rows a removal reads again before it holds the post of an ad. */
const stored = new Map<string, unknown>();

function makePlacement(overrides: Record<string, unknown> = {}) {
  const placement = {
    id: 'placement-1',
    workspaceId: 'ws-1',
    telegramAdSaleId: 'sale-1',
    telegramChannelId: 'channel-1',
    telegramChannelNetworkId: null,
    pricingSnapshotId: null,
    telegramAdProductId: null,
    status: TelegramAdPlacementStatus.DRAFT,
    scheduledAt: new Date('2026-08-02T10:00:00.000Z'),
    timezone: 'UTC',
    pricingMode: TelegramAdPricingMode.CPM,
    expectedViews: 1000,
    quotedCpm: null,
    recommendedPrice: decimal(150),
    minimumPrice: decimal(120),
    agreedPrice: decimal(150),
    currency: 'USD',
    scheduledManagedAt: null,
    topDurationMinutesSnapshot: null,
    feedDurationHoursSnapshot: null,
    deleteAfterHoursSnapshot: 24,
    isPermanentSnapshot: false,
    manualPriceReason: null,
    managedPostId: null,
    telegramPostId: null,
    publishedAt: null,
    plannedDeleteAt: null,
    deletedAt: null,
    lastDeletionAttemptAt: null,
    lastDeletionError: null,
    actualViews24h: null,
    actualViews48h: null,
    actualViewsFinal: null,
    actualCpm: null,
    completedAt: null,
    createdAt: new Date('2026-07-31T00:00:00.000Z'),
    updatedAt: new Date('2026-07-31T00:00:00.000Z'),
    paymentAllocations: [],
    recognizedAllocations: [],
    managedPost: null,
    telegramPost: null,
    ...overrides,
  };
  stored.set(placement.id, placement);
  return placement;
}

function makeSale(overrides: Record<string, unknown> = {}) {
  return {
    id: 'sale-1',
    workspaceId: 'ws-1',
    advertiserName: 'Advertiser',
    advertiserTelegram: null,
    advertiserContact: null,
    title: 'Sale',
    notes: null,
    status: TelegramAdSaleStatus.DRAFT,
    settlementCurrency: 'USD',
    reservedUntil: null,
    createdByUserId: 'user-1',
    assignedMemberId: 'member-1',
    createdAt: new Date('2026-07-31T00:00:00.000Z'),
    updatedAt: new Date('2026-07-31T00:00:00.000Z'),
    placements: [makePlacement()],
    payments: [],
    ...overrides,
  };
}

function makePayment(overrides: Record<string, unknown> = {}) {
  return {
    id: 'payment-1',
    workspaceId: 'ws-1',
    telegramAdSaleId: 'sale-1',
    accountId: 'account-1',
    transactionId: 'tx-1',
    amount: decimal(120),
    currency: 'USD',
    amountInPrimaryCurrency: decimal(120),
    exchangeRateToPrimary: decimal(1),
    paidAt: new Date('2026-08-01T09:00:00.000Z'),
    notes: 'First tranche',
    status: TelegramAdSalePaymentStatus.ACTIVE,
    idempotencyKey: 'idem-1',
    reversalTransactionId: null,
    voidedAt: null,
    voidReason: null,
    createdByUserId: 'user-1',
    createdAt: new Date('2026-08-01T09:00:00.000Z'),
    updatedAt: new Date('2026-08-01T09:00:00.000Z'),
    allocations: [
      {
        id: 'allocation-1',
        workspaceId: 'ws-1',
        telegramAdSalePaymentId: 'payment-1',
        telegramAdSalePlacementId: 'placement-1',
        amount: decimal(120),
        currency: 'USD',
        amountInPrimaryCurrency: decimal(120),
        createdAt: new Date('2026-08-01T09:00:00.000Z'),
        payment: null,
      },
    ],
    account: {
      id: 'account-1',
      workspaceId: 'ws-1',
      name: 'Main account',
      currency: 'USD',
    },
    transaction: {
      id: 'tx-1',
      workspaceId: 'ws-1',
      accountId: 'account-1',
      currency: 'USD',
      amountInPrimaryCurrency: decimal(120),
      exchangeRateToPrimary: decimal(1),
      deletedAt: null,
      date: new Date('2026-08-01T09:00:00.000Z'),
      amount: decimal(120),
      type: TransactionType.income,
      category: 'Channel Advertising Revenue',
    },
    reversalTransaction: null,
    ...overrides,
  };
}

function createService() {
  const prisma: any = {
    workspace: { findUnique: jest.fn(), findUniqueOrThrow: jest.fn() },
    workspaceMember: { findFirst: jest.fn() },
    account: { findFirst: jest.fn() },
    transactionCategory: { findFirst: jest.fn() },
    transaction: { create: jest.fn(), deleteMany: jest.fn() },
    telegramManagedPost: {
      findUnique: jest.fn().mockResolvedValue(null),
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn(),
      updateMany: jest.fn(),
      deleteMany: jest.fn(),
    },
    telegramPostMetricSnapshot: { findMany: jest.fn() },
    telegramChannel: {
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
    },
    telegramChannelNetwork: { findFirst: jest.fn() },
    telegramAdSale: {
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      findUniqueOrThrow: jest.fn(),
    },
    telegramAdProduct: {
      findFirst: jest.fn(),
      create: jest.fn(),
      createMany: jest.fn(),
      update: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn(),
    },
    telegramAdSchedulePolicy: {
      findFirst: jest.fn(),
      upsert: jest.fn(),
      findMany: jest.fn(),
    },
    telegramAdInventoryDailySnapshot: {
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    telegramAdSalesWorkspaceSettings: {
      findUnique: jest.fn(),
      upsert: jest.fn(),
    },
    telegramAdCrmWorkspaceSettings: {
      findUnique: jest.fn(),
      create: jest.fn(),
      upsert: jest.fn(),
    },
    telegramAdvertiser: {
      findFirst: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    telegramAdvertiserContact: {
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      deleteMany: jest.fn(),
    },
    telegramAdvertiserActivity: {
      create: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn(),
    },
    telegramAdvertiserTask: {
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    telegramCrmPeer: {
      findFirst: jest.fn().mockResolvedValue(null),
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      create: jest.fn(),
    },
    telegramCrmConversation: { updateMany: jest.fn() },
    telegramAdPriceSnapshot: {
      create: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
    },
    telegramAdSalePlacement: {
      findFirst: jest.fn((query?: any) =>
        Promise.resolve(
          query?.select?.lastDeletionAttemptAt ? stored.get(query.where.id) : undefined,
        ),
      ),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findMany: jest.fn().mockResolvedValue([]),
      findUniqueOrThrow: jest.fn(),
      aggregate: jest.fn().mockResolvedValue({
        _sum: { agreedPrice: decimal(0) },
      }),
    },
    telegramAdSalePaymentAllocation: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    telegramAdSalePayment: {
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn(),
      update: jest.fn(),
    },
    telegramPost: {
      findUnique: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn(),
      findFirst: jest.fn(),
      deleteMany: jest.fn(),
    },
    telegramBotRuntimeInstance: { findFirst: jest.fn() },
    telegramUserAccountIntegration: { findFirst: jest.fn() },
    telegramChannelAudienceSnapshot: { findFirst: jest.fn() },
    $queryRaw: jest.fn().mockResolvedValue([]),
    $executeRaw: jest.fn().mockResolvedValue(0),
    $transaction: jest.fn(async (operation: any) =>
      typeof operation === 'function'
        ? operation(prisma)
        : Promise.all(operation),
    ),
  };
  prisma.telegramAdSchedulePolicy.findMany.mockImplementation(async () => {
    const policy = await prisma.telegramAdSchedulePolicy.findFirst();
    return policy ? [policy] : [];
  });
  const workspaceService: any = {
    resolveWorkspaceIdForUser: jest.fn().mockResolvedValue('ws-1'),
    resolveAssignedMemberId: jest.fn().mockResolvedValue({
      workspaceId: 'ws-1',
      assignedMemberId: 'member-1',
    }),
  };
  prisma.workspaceMember.findFirst.mockResolvedValue({
    id: 'member-1',
  });
  prisma.workspace.findUniqueOrThrow.mockResolvedValue({ timezone: 'UTC' });
  prisma.telegramAdSalesWorkspaceSettings.upsert.mockResolvedValue({
    workspaceId: 'ws-1',
    createdAt: new Date('2026-08-01T00:00:00.000Z'),
    updatedAt: new Date('2026-08-01T00:00:00.000Z'),
  });
  prisma.telegramAdSalesWorkspaceSettings.findUnique.mockResolvedValue({
    workspaceId: 'ws-1',
    createdAt: new Date('2026-08-01T00:00:00.000Z'),
    updatedAt: new Date('2026-08-01T00:00:00.000Z'),
  });
  const logger: any = { info: jest.fn() };
  const responseCache: any = {
    getOrSet: jest.fn(
      async (_key: string, _ttlMs: number, load: () => Promise<unknown>) =>
        load(),
    ),
    clearByPrefix: jest.fn(),
  };
  const currencyConversionService: any = {
    getRate: jest.fn().mockResolvedValue(1),
    convertCurrency: jest.fn(),
    prepareHistoricalRateSources: jest.fn(),
  };
  const financeCategoriesService: any = {
    ensureSystemCategories: jest.fn().mockResolvedValue(undefined),
  };
  const telegramChannelsService: any = {
    createManagedPost: jest.fn(),
    scheduleManagedPost: jest.fn(),
    publishManagedPostNow: jest.fn(),
    cancelScheduledManagedPost: jest.fn(),
    settleNativeCancellation: jest.fn().mockResolvedValue('UNKNOWN'),
    inspectPastNativeSchedule: jest.fn(),
    returnManagedPostToDraft: jest.fn(),
    syncManagedPosts: jest.fn(),
    deleteManagedPost: jest.fn(),
  };
  const telegramPostGroupsService: any = {
    ensureAdvertiseSystemGroup: jest
      .fn()
      .mockResolvedValue({ id: 'advertise-group-1' }),
    addPostsToGroup: jest.fn(),
  };
  const mtprotoClient: any = {
    deletePublishedMessages: jest.fn(({ messageIds }) => Promise.resolve(messageIds)),
  };
  const managedPostMoves: any = { request: jest.fn() };
  const sourceAccessService: any = { sourcesForChannel: jest.fn() };
  const encryptionService: any = { decrypt: jest.fn() };
  const telegramChannelAccessService: any = {
    botTokenForSource: jest.fn(),
    checkInlineButtonPublishingAccess: jest.fn(),
    checkProductionBotPublishingAccess: jest.fn(),
  };
  const telegramBotApiClient: any = { deleteMessage: jest.fn() };
  const notificationProjector: any = {
    placementMissed: jest.fn().mockResolvedValue([{ id: 'notification-1' }]),
    contactVisibilityChanged: jest.fn().mockResolvedValue([]),
    invalidateVisibility: jest.fn(),
    publish: jest.fn(),
  };
  const botConfirmation: any = {
    sendScheduledOnce: jest.fn().mockResolvedValue(undefined),
    sendPublishedOnce: jest.fn().mockResolvedValue(undefined),
  };
  const service = new TelegramAdSalesService(
    prisma,
    workspaceService,
    logger,
    responseCache,
    currencyConversionService,
    financeCategoriesService,
    telegramChannelsService,
    telegramPostGroupsService,
    telegramChannelsService,
    telegramChannelsService,
    telegramChannelsService,
    managedPostMoves,
    mtprotoClient,
    sourceAccessService,
    encryptionService,
    telegramChannelAccessService,
    telegramBotApiClient,
    botConfirmation,
    notificationProjector,
  );
  return {
    service,
    prisma,
    workspaceService,
    logger,
    responseCache,
    currencyConversionService,
    financeCategoriesService,
    telegramChannelsService,
    telegramPostGroupsService,
    sourceAccessService,
    telegramChannelAccessService,
    telegramBotApiClient,
    mtprotoClient,
    encryptionService,
    notificationProjector,
    botConfirmation,
  };
}

/** What the final transaction of a sale deletion reads about its post. */
const stillLinkedPost = {
  workspaceId: 'ws-1',
  telegramChannelId: 'channel-1',
  managedPostId: 'managed-post-1',
  managedPost: { workspaceId: 'ws-1', telegramChannelId: 'channel-1' },
};

function createFinancialReviewService() {
  type Delegate<Method extends string> = Record<Method, jest.Mock>;
  return createService() as unknown as {
    service: TelegramAdSalesService;
    prisma: {
      telegramAdSale: Delegate<
        'findFirst' | 'findUniqueOrThrow' | 'update' | 'delete'
      >;
      telegramAdSalePayment: Delegate<'findFirst' | 'findMany' | 'count'>;
      telegramAdSalePlacement: Delegate<'findFirst' | 'findMany' | 'update' | 'updateMany'>;
      telegramAdSalePaymentAllocation: Delegate<'findMany'>;
      telegramManagedPost: Delegate<'update' | 'deleteMany'>;
      telegramPost: Delegate<'deleteMany'>;
      account: Delegate<'findFirst'>;
      transaction: Delegate<'deleteMany'>;
      transactionCategory: Delegate<'findFirst'>;
      workspace: Delegate<'findUnique'>;
      $transaction: jest.Mock;
    };
    telegramChannelsService: Delegate<
      'cancelScheduledManagedPost' | 'settleNativeCancellation' | 'scheduleManagedPost' | 'inspectPastNativeSchedule'
    >;
  };
}

function mockPricingPreview(
  service: TelegramAdSalesService,
  overrides: Record<string, unknown> = {},
) {
  return jest
    .spyOn((service as any).pricingReader, 'previewFromSource')
    .mockReturnValue({
      expectedViews: 1500,
      averageViews: null,
      medianViews: null,
      adjustedViews: null,
      postsSampleCount: 0,
      dataQuality: 'READY',
      warnings: [],
      fallbackSource: 'POSTS',
      methodVersion: 'test',
      sample: [],
      pricingWindowHours: null,
      pricingWindowLabel: 'Post',
      currency: 'USD',
      recommendedPrice: '18',
      minimumPrice: '18',
      targetCpm: '12',
      ...overrides,
    });
}

describe('TelegramAdSalesService', () => {
  it('keeps Telegram identity and active Deal projections in advertiser search', async () => {
    const { service, prisma } = createService();
    prisma.telegramAdvertiser.findMany.mockResolvedValue([
      {
        id: 'contact-1',
        displayName: 'Peer Contact',
        stage: TelegramCrmContactStage.LEAD,
        crmPeers: [{ telegramUserId: '778899' }],
        _count: { sales: 1 },
        contacts: [],
        totalRevenueInPrimaryCurrency: decimal(0),
        averageOrderValueInPrimaryCurrency: decimal(0),
        createdAt: new Date('2026-08-01T00:00:00.000Z'),
        updatedAt: new Date('2026-08-02T00:00:00.000Z'),
      },
    ]);

    const result = await service.advertiserSearch('user-1', {
      q: 'Peer',
      limit: 10,
    });

    expect(prisma.telegramAdvertiser.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          crmPeers: expect.any(Object),
          _count: expect.any(Object),
        }),
      }),
    );
    expect(result[0]).toEqual(
      expect.objectContaining({
        telegramUserId: '778899',
        status: TelegramAdvertiserStatus.ACTIVE,
      }),
    );
  });

  it('limits CRM defaults to LEADS and searches all CRM statuses when no filter is given', async () => {
    const { service, prisma } = createService();
    prisma.telegramAdvertiser.findMany.mockResolvedValue([]);

    await service.advertiserSearch(
      'user-1',
      { q: '', limit: 20, manualSalesStatus: 'LEADS' },
      'member-1',
    );
    expect(prisma.telegramAdvertiser.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: expect.any(String),
          archivedAt: null,
          ownerMemberId: 'member-1',
          manualSalesStatus: 'LEADS',
        }),
        take: 20,
      }),
    );

    await service.advertiserSearch('user-1', { q: 'VIP', limit: 20 });
    const [search] = prisma.telegramAdvertiser.findMany.mock.lastCall!;
    expect(search.where).not.toHaveProperty('manualSalesStatus');
    expect(search.where.OR).toContainEqual({
      displayName: { contains: 'VIP', mode: 'insensitive' },
    });
  });

  it('hydrates sale-list metrics from the managed post Telegram message', async () => {
    const { service, prisma } = createService();
    const sale = makeSale({
      assignedMember: null,
      placements: [
        makePlacement({
          managedPost: { workspaceId: 'ws-1', telegramChannelId: 'channel-1', telegramMessageIds: ['42'] },
          telegramPost: null,
        }),
      ],
    });
    prisma.$transaction.mockResolvedValue([[sale], 1]);
    prisma.telegramPost.findMany.mockResolvedValue([
      {
        id: 'telegram-post-42',
        telegramChannelId: 'channel-1',
        telegramMessageId: '42',
        viewsCount: 1,
        forwardsCount: 0,
        reactionsCount: 0,
        commentsCount: 0,
        postDate: new Date('2026-08-27T09:31:00.000Z'),
      },
    ]);

    const result = await service.listSales('user-1', {
      page: 1,
      pageSize: 25,
    });

    expect(result.items[0].placements[0].telegramPost).toEqual(
      expect.objectContaining({ viewsCount: 1 }),
    );
    expect(prisma.telegramPost.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: 'ws-1',
          OR: [{ telegramChannelId: 'channel-1', telegramMessageId: '42' }],
        }),
      }),
    );
  });

  it('strictly scopes a client deal list by advertiser id', async () => {
    const { service, prisma } = createService();
    prisma.telegramAdvertiser.findFirst.mockResolvedValue({
      telegramUsername: 'Artur_Pikhulia',
    });
    prisma.$transaction.mockResolvedValue([[], 0]);

    await service.listSales('user-1', {
      page: 1,
      pageSize: 25,
      advertiserId: 'advertiser-1',
    });

    expect(prisma.telegramAdSale.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workspaceId: 'ws-1', advertiserId: 'advertiser-1' },
      }),
    );
  });

  it.each([
    ['UAH', 41, { amount: '738', currency: 'UAH' }],
    ['USD', null, { amount: '18', currency: 'USD' }],
    ['UAH', null, { amount: '18', currency: 'USD', rateUnavailable: true }],
  ])('values a USD deal displayed in %s with dated rate %s', async (currency, rate, expected) => {
    const { service, prisma, currencyConversionService } = createService();
    const sale = makeSale({ externalAgreedAmount: decimal(18), placements: [] });
    prisma.telegramAdSale.findFirst.mockResolvedValue(sale);
    currencyConversionService.prepareHistoricalRateSources.mockResolvedValue(
      new Map([[sale.createdAt.toISOString(), { getRate: jest.fn().mockResolvedValue(rate) }]]),
    );

    const result = await service.getSaleForDisplay(sale.workspaceId, sale.id, currency);

    expect(result.displayAgreedAmount).toEqual(expected);
    expect(result.totalAgreedAmount).toBe('18');
    expect(prisma.telegramAdSale.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: sale.id, workspaceId: sale.workspaceId } }),
    );
    if (currency === 'USD') {
      expect(currencyConversionService.prepareHistoricalRateSources).not.toHaveBeenCalled();
    } else {
      expect(currencyConversionService.prepareHistoricalRateSources).toHaveBeenCalledWith(sale.workspaceId, [sale.createdAt]);
    }
  });

  it('reads the text of a post linked from the channel, which has no managed copy', async () => {
    const { service, prisma } = createService();
    const sale = makeSale({
      placements: [
        makePlacement({
          managedPost: null,
          telegramPostId: 'post-1',
          telegramPost: { id: 'post-1', workspaceId: 'ws-1', telegramChannelId: 'channel-1', telegramMessageId: '42', postDate: new Date() },
        }),
      ],
    });
    prisma.telegramAdSale.findFirst.mockResolvedValue(sale);
    prisma.telegramPost.findMany.mockResolvedValue([{ id: 'post-1', text: 'First line' }]);

    const result = await service.getSaleForDisplay('ws-1', sale.id, 'USD');

    expect(result.placements[0].telegramPost?.text).toBe('First line');
    expect(prisma.telegramPost.findMany).toHaveBeenCalledWith({
      where: { workspaceId: 'ws-1', id: { in: ['post-1'] } },
      select: { id: true, text: true },
    });
  });

  it('shows a zeroed external deal as free (total 0)', async () => {
    const { service, prisma } = createService();
    const sale = makeSale({ externalAgreedAmount: decimal(0), placements: [] });
    prisma.telegramAdSale.findFirst.mockResolvedValue(sale);

    const result = await service.getSaleForDisplay(sale.workspaceId, sale.id, 'USD');

    expect(result.totalAgreedAmount).toBe('0');
    expect(result.displayAgreedAmount).toEqual({ amount: '0', currency: 'USD' });
  });

  it('values placement and payment displays on their respective dates and keeps missing-rate amounts', async () => {
    const { service, prisma, currencyConversionService } = createService();
    const payment = makePayment();
    const sale = makeSale({
      placements: [
        makePlacement({ agreedPrice: decimal(18) }),
        makePlacement({ id: 'eur-placement', currency: 'EUR', agreedPrice: decimal(5) }),
      ],
      payments: [payment],
    });
    prisma.telegramAdSale.findFirst.mockResolvedValue(sale);
    currencyConversionService.prepareHistoricalRateSources.mockResolvedValue(new Map([
      [sale.createdAt.toISOString(), { getRate: (from: string) => from === 'USD' ? 40 : null }],
      [payment.paidAt.toISOString(), { getRate: () => 41 }],
    ]));

    const result = await service.getSaleForDisplay(sale.workspaceId, sale.id, 'UAH');

    expect(result.displayAgreedByCurrency).toEqual([
      { amount: '5', currency: 'EUR', rateUnavailable: true },
      { amount: '720', currency: 'UAH' },
    ]);
    expect(result.displayPlacementAmounts).toEqual({
      'placement-1': [{ amount: '4920', currency: 'UAH' }],
      'eur-placement': [{ amount: '5', currency: 'EUR', rateUnavailable: true }],
    });
    expect(result.displayPaymentAmounts).toEqual({ 'payment-1': { amount: '4920', currency: 'UAH' } });
    expect(result.payments[0].amount).toBe('120');
    expect(currencyConversionService.prepareHistoricalRateSources).toHaveBeenCalledTimes(1);
  });

  it('hydrates deal-detail metrics from the same managed post as the sale list', async () => {
    const { service, prisma } = createService();
    prisma.telegramAdSale.findFirst.mockResolvedValue(
      makeSale({
        assignedMember: null,
        placements: [
          makePlacement({
            managedPost: { workspaceId: 'ws-1', telegramChannelId: 'channel-1', telegramMessageIds: ['42'] },
            telegramPost: null,
          }),
        ],
      }),
    );
    prisma.telegramPost.findMany.mockResolvedValue([
      {
        id: 'wrong-channel-post-42',
        workspaceId: 'ws-1',
        telegramChannelId: 'channel-2',
        telegramMessageId: '42',
        viewsCount: 879,
        forwardsCount: 14,
        reactionsCount: 20,
        commentsCount: 0,
        postDate: new Date('2026-08-27T09:31:00.000Z'),
      },
      {
        id: 'telegram-post-42',
        workspaceId: 'ws-1',
        telegramChannelId: 'channel-1',
        telegramMessageId: '42',
        viewsCount: 1,
        forwardsCount: 0,
        reactionsCount: 0,
        commentsCount: 0,
        postDate: new Date('2026-08-27T09:31:00.000Z'),
      },
    ]);

    const result = await service.getSale('user-1', 'sale-1');

    expect(result.placements[0].telegramPost).toEqual(
      expect.objectContaining({
        viewsCount: 1,
        reactionsCount: 0,
        commentsCount: 0,
        forwardsCount: 0,
      }),
    );
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('persists and returns an external new-sale origin', async () => {
    const { service, prisma } = createService();
    prisma.telegramAdSale.create.mockImplementation(({ data }: any) =>
      Promise.resolve(
        makeSale({
          ...data,
          advertiserId: null,
          origin: TelegramAdSaleOrigin.DIRECT_EXTERNAL,
          placements: [],
        }),
      ),
    );

    const sale = await service.createSale('user-1', {
      advertiserId: null,
      advertiserName: 'Exchange advertiser',
      settlementCurrency: 'USD',
      origin: TelegramAdSaleOrigin.DIRECT_EXTERNAL,
    });

    expect(prisma.telegramAdSale.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          origin: TelegramAdSaleOrigin.DIRECT_EXTERNAL,
        }),
      }),
    );
    expect(sale.origin).toBe(TelegramAdSaleOrigin.DIRECT_EXTERNAL);
  });

  it('replaces stale buyer snapshots when a deal buyer is edited', async () => {
    const { service, prisma } = createService();
    (service as any).operations.recalculateAdvertiserStats = jest.fn();
    const existing = makeSale({
      advertiserId: 'advertiser-old',
      advertiser: { id: 'advertiser-old', displayName: 'Old buyer' },
      advertiserName: 'Old buyer',
      advertiserNameSnapshot: 'Old buyer',
      advertiserTelegram: '@old_buyer',
      advertiserTelegramSnapshot: '@old_buyer',
    });
    prisma.telegramAdSale.findFirst.mockResolvedValue(existing);
    prisma.telegramAdvertiser.create.mockResolvedValue({
      id: 'advertiser-new', displayName: 'new_buyer', telegramUsername: 'new_buyer', companyName: null,
    });
    prisma.telegramAdSale.update.mockImplementation(({ data }: any) =>
      Promise.resolve(makeSale({ ...existing, ...data, advertiser: null })),
    );

    await service.updateSale('user-1', 'sale-1', {
      advertiserId: null,
      advertiserName: 'new_buyer',
      advertiserContact: '@new_buyer',
      advertiserTelegram: '@new_buyer',
    });

    expect(prisma.telegramAdSale.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          advertiserId: 'advertiser-new',
          advertiserNameSnapshot: 'new_buyer',
          advertiserTelegramSnapshot: 'new_buyer',
        }),
      }),
    );
  });

  it('updates seller attribution independently from deal assignment', async () => {
    const { service, prisma } = createService();
    const existing = makeSale({ assignedMemberId: null, sellerMemberId: null });
    prisma.telegramAdSale.findFirst.mockResolvedValue(existing);
    prisma.telegramAdSale.update.mockImplementation(({ data }: any) =>
      Promise.resolve(makeSale({ ...existing, ...data })),
    );

    await service.updateSale('user-1', 'sale-1', {
      sellerMemberId: 'member-1',
    });

    expect(prisma.telegramAdSale.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          sellerMemberId: 'member-1',
          sellerCommissionEnabled: false,
          sellerCommissionRate: 0,
        }),
      }),
    );
  });

  it.each(['dedicated endpoint', 'generic PATCH'] as const)(
    '%s cancellation does not invoke Telegram delivery',
    async (path) => {
      const { service, prisma, mtprotoClient, telegramBotApiClient } =
        createService();
      const existing = makeSale({
        status: TelegramAdSaleStatus.DRAFT,
        payments: [],
      });
      prisma.telegramAdSale.findFirst.mockResolvedValue(existing);
      prisma.telegramAdSale.findUniqueOrThrow.mockResolvedValue(
        makeSale({
          ...existing,
          status: TelegramAdSaleStatus.CANCELLED,
          placements: existing.placements.map((placement: any) => ({
            ...placement,
            status: TelegramAdPlacementStatus.CANCELLED,
          })),
        }),
      );

      if (path === 'generic PATCH') {
        await service.updateSale('user-1', 'sale-1', {
          status: TelegramAdSaleStatus.CANCELLED,
        });
      } else {
        await service.cancelSale('user-1', 'sale-1');
      }

      expect(mtprotoClient.deletePublishedMessages).not.toHaveBeenCalled();
      expect(telegramBotApiClient.deleteMessage).not.toHaveBeenCalled();
    },
  );

  it('rejects an explicitly repeated currency if a concurrent change committed', async () => {
    const { service, prisma } = createFinancialReviewService();
    prisma.telegramAdSale.findFirst
      .mockResolvedValueOnce(makeSale({ settlementCurrency: 'USD' }))
      .mockResolvedValueOnce({ settlementCurrency: 'EUR' });
    await expect(
      service.updateSale('user-1', 'sale-1', { settlementCurrency: 'USD' }),
    ).rejects.toThrow('Deal currency changed before saving');
    expect(prisma.telegramAdSale.update).not.toHaveBeenCalled();
  });

  it.each([
    ['drops the expected account', undefined, null],
    ['takes the new expected account', 'account-eur', 'account-eur'],
  ])(
    'a new currency of an unpaid deal %s (#9888)',
    async (_case, expectedAccountId, saved) => {
      const { service, prisma } = createFinancialReviewService();
      prisma.telegramAdSale.findFirst.mockResolvedValue(
        makeSale({
          payments: [],
          settlementCurrency: 'USD',
          expectedAccountId: 'account-usd',
        }),
      );
      prisma.account.findFirst.mockResolvedValue({
        id: 'account-eur',
        currency: 'EUR',
      });
      prisma.telegramAdSale.update.mockResolvedValue(makeSale());
      await service.updateSale('user-1', 'sale-1', {
        settlementCurrency: 'EUR',
        expectedAccountId,
      });
      expect(prisma.telegramAdSale.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            settlementCurrency: 'EUR',
            expectedAccountId: saved,
          }),
        }),
      );
    },
  );

  it('rejects settlement currency change on a paid deal', async () => {
    const { service, prisma } = createFinancialReviewService();
    prisma.telegramAdSale.findFirst.mockResolvedValue(
      makeSale({ payments: [makePayment()] }),
    );
    await expect(
      service.updateSale('user-1', 'sale-1', {
        settlementCurrency: 'EUR',
      }),
    ).rejects.toThrow('Cannot change the settlement currency of a paid sale');
    expect(prisma.telegramAdSale.update).not.toHaveBeenCalled();
  });

  it('refuses cancellation if an active payment arrived after reading the deal', async () => {
    const { service, prisma } = createFinancialReviewService();
    prisma.telegramAdSale.findFirst.mockResolvedValue(
      makeSale({ payments: [] }),
    );
    prisma.telegramAdSalePayment.count.mockResolvedValue(1);
    await expect(service.cancelSale('user-1', 'sale-1')).rejects.toThrow(
      'Cannot cancel paid sale',
    );
    expect(prisma.telegramAdSale.update).not.toHaveBeenCalled();
    expect(prisma.telegramAdSalePlacement.updateMany).not.toHaveBeenCalled();
  });

  it('deletes the sale and all linked local finance and post records', async () => {
    const { service, prisma } = createFinancialReviewService();
    prisma.telegramAdSale.findFirst.mockResolvedValue(
      makeSale({
        advertiserId: null,
        payments: [
          makePayment({
            transaction: { id: 'tx-1' },
            reversalTransaction: { id: 'tx-reversal-1' },
          }),
        ],
        placements: [
          makePlacement({
            publishedAt: null,
            managedPost: { workspaceId: 'ws-1', telegramChannelId: 'channel-1', id: 'managed-post-1', telegramMessageIds: [], telegramScheduledMessageIds: [] },
            telegramPost: { workspaceId: 'ws-1', telegramChannelId: 'channel-1', id: 'telegram-post-1', telegramMessageId: '42' },
          }),
        ],
      }),
    );
    prisma.telegramAdSale.delete.mockResolvedValue({ id: 'sale-1' });
    prisma.telegramAdSalePlacement.findMany.mockResolvedValue([stillLinkedPost]);
    prisma.telegramAdSalePayment.findMany.mockResolvedValue([
      { transactionId: 'tx-1', reversalTransactionId: 'tx-reversal-1' },
      {
        transactionId: 'new-receipt-after-initial-read',
        reversalTransactionId: null,
      },
    ]);

    await expect(service.deleteSale('user-1', 'sale-1')).resolves.toEqual({
      id: 'sale-1',
      channelIds: ['channel-1'],
    });
    expect(prisma.telegramAdSale.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'sale-1', workspaceId: 'ws-1' }),
      }),
    );
    expect(prisma.telegramAdSale.delete).toHaveBeenCalledWith({
      where: { id: 'sale-1', workspaceId: 'ws-1' },
    });
    expect(prisma.transaction.deleteMany).toHaveBeenCalledWith({
      where: {
        workspaceId: 'ws-1',
        id: { in: ['tx-1', 'tx-reversal-1', 'new-receipt-after-initial-read'] },
      },
    });
    expect(prisma.telegramManagedPost.deleteMany).toHaveBeenCalledWith({
      where: { workspaceId: 'ws-1', id: { in: ['managed-post-1'] }, adSalePlacements: { none: expect.anything() } },
    });
    expect(prisma.telegramPost.deleteMany).toHaveBeenCalledWith({
      where: { workspaceId: 'ws-1', id: { in: ['telegram-post-1'] }, adSalePlacements: { none: expect.anything() } },
    });
  });

  it('keeps the deal and local records when Telegram post deletion fails', async () => {
    const { service, prisma } = createService();
    prisma.telegramPost.findMany.mockResolvedValue([]);
    prisma.telegramAdSale.findFirst.mockResolvedValue(
      makeSale({
        placements: [
          makePlacement({
            publishedAt: new Date('2026-08-22T09:00:00.000Z'),
            deletedAt: null,
            managedPost: { workspaceId: 'ws-1', telegramChannelId: 'channel-1', id: 'managed-post-1', telegramMessageIds: ['42'], telegramScheduledMessageIds: [] },
          }),
        ],
      }),
    );
    jest
      .spyOn(service as any, 'deletePublishedPlacement')
      .mockRejectedValue(new BadRequestException('Telegram deletion failed'));

    await expect(service.deleteSale('user-1', 'sale-1')).rejects.toThrow(
      'Telegram deletion failed',
    );

    expect(prisma.telegramAdSale.delete).not.toHaveBeenCalled();
    expect(prisma.transaction.deleteMany).not.toHaveBeenCalled();
  });

  describe('deleting a sale whose native schedule time has passed', () => {
    const pastPlacement = () =>
      makePlacement({
        publishedAt: null,
        managedPost: {
          workspaceId: 'ws-1',
          telegramChannelId: 'channel-1',
          id: 'managed-post-1',
          telegramMessageIds: [],
          telegramScheduledMessageIds: ['81'],
          scheduledAt: new Date('2020-01-01T00:00:00.000Z'),
        },
      });

    it('finishes deleting a past schedule whose cancellation was already acknowledged', async () => {
      const { service, prisma, telegramChannelsService } = createFinancialReviewService();
      prisma.telegramAdSale.findFirst.mockResolvedValue(makeSale({ advertiserId: null, placements: [pastPlacement()] }));
      prisma.telegramAdSalePayment.findMany.mockResolvedValue([]);
      prisma.telegramAdSalePlacement.findMany.mockResolvedValue([stillLinkedPost]);
      telegramChannelsService.settleNativeCancellation.mockResolvedValue('REMOVED');
      telegramChannelsService.cancelScheduledManagedPost.mockResolvedValue('native-cancel-acked:fixture');

      await expect(service.deleteSale('user-1', 'sale-1')).resolves.toMatchObject({ id: 'sale-1' });
      expect(prisma.telegramAdSale.delete).toHaveBeenCalled();
      expect(telegramChannelsService.inspectPastNativeSchedule).not.toHaveBeenCalled();
    });

    it('answers 409 and keeps the sale when the past message left the queue (may be published, never orphaned)', async () => {
      const { service, prisma, telegramChannelsService } = createFinancialReviewService();
      prisma.telegramAdSale.findFirst.mockResolvedValue(
        makeSale({ advertiserId: null, placements: [pastPlacement()] }),
      );
      telegramChannelsService.inspectPastNativeSchedule.mockResolvedValue('NOT_IN_QUEUE');

      await expect(service.deleteSale('user-1', 'sale-1')).rejects.toMatchObject({
        status: 409,
        response: expect.objectContaining({ code: 'TELEGRAM_AD_SALE_DELETE_SCHEDULE_UNRESOLVED' }),
      });
      expect(telegramChannelsService.cancelScheduledManagedPost).not.toHaveBeenCalled();
      expect(telegramChannelsService.scheduleManagedPost).not.toHaveBeenCalled();
      expect(prisma.telegramAdSale.delete).not.toHaveBeenCalled();
    });

    it('does not cancel a future placement when another placement is past-due and blocked', async () => {
      const { service, prisma, telegramChannelsService } = createFinancialReviewService();
      const future = makePlacement({
        id: 'placement-2',
        publishedAt: null,
        managedPost: {
          workspaceId: 'ws-1',
          telegramChannelId: 'channel-1',
          id: 'managed-post-2',
          telegramMessageIds: [],
          telegramScheduledMessageIds: ['82'],
          scheduledAt: new Date('2999-01-01T00:00:00.000Z'),
        },
      });
      prisma.telegramAdSale.findFirst.mockResolvedValue(
        makeSale({ advertiserId: null, placements: [future, pastPlacement()] }),
      );
      telegramChannelsService.inspectPastNativeSchedule.mockResolvedValue('STILL_SCHEDULED');

      await expect(service.deleteSale('user-1', 'sale-1')).rejects.toMatchObject({ status: 409 });
      expect(telegramChannelsService.cancelScheduledManagedPost).not.toHaveBeenCalled();
    });

    it('turns a plain cancellation error for a future schedule into 409', async () => {
      const { service, prisma, telegramChannelsService } = createFinancialReviewService();
      const future = makePlacement({
        publishedAt: null,
        managedPost: {
          workspaceId: 'ws-1',
          telegramChannelId: 'channel-1',
          id: 'managed-post-2',
          telegramMessageIds: [],
          telegramScheduledMessageIds: ['82'],
          scheduledAt: new Date('2999-01-01T00:00:00.000Z'),
        },
      });
      prisma.telegramAdSale.findFirst.mockResolvedValue(
        makeSale({ advertiserId: null, placements: [future] }),
      );
      telegramChannelsService.cancelScheduledManagedPost.mockRejectedValue(
        new Error('The Telegram cancellation is active or requires reconciliation.'),
      );

      await expect(service.deleteSale('user-1', 'sale-1')).rejects.toMatchObject({ status: 409 });
      expect(prisma.telegramAdSale.delete).not.toHaveBeenCalled();
    });

    it('answers 409 (not 500) and keeps the sale when the past message is still queued', async () => {
      const { service, prisma, telegramChannelsService } = createFinancialReviewService();
      prisma.telegramAdSale.findFirst.mockResolvedValue(
        makeSale({ advertiserId: null, placements: [pastPlacement()] }),
      );
      telegramChannelsService.inspectPastNativeSchedule.mockResolvedValue('STILL_SCHEDULED');

      await expect(service.deleteSale('user-1', 'sale-1')).rejects.toMatchObject({
        status: 409,
        response: expect.objectContaining({ code: 'TELEGRAM_AD_SALE_DELETE_SCHEDULE_UNRESOLVED' }),
      });
      expect(prisma.telegramAdSale.delete).not.toHaveBeenCalled();
    });

    it('answers 409 with an action when Telegram cannot be reached', async () => {
      const { service, prisma, telegramChannelsService } = createFinancialReviewService();
      prisma.telegramAdSale.findFirst.mockResolvedValue(
        makeSale({ advertiserId: null, placements: [pastPlacement()] }),
      );
      telegramChannelsService.inspectPastNativeSchedule.mockRejectedValue(new Error('timeout'));

      await expect(service.deleteSale('user-1', 'sale-1')).rejects.toMatchObject({
        status: 409,
        response: expect.objectContaining({ action: expect.any(String) }),
      });
      expect(prisma.telegramAdSale.delete).not.toHaveBeenCalled();
    });
  });

  it.each(['REMOVED', 'STANDS'] as const)('handles a failed cancellation when settlement says %s', async (outcome) => {
    const { service, prisma, telegramChannelsService } = createFinancialReviewService();
    prisma.telegramAdSale.findFirst.mockResolvedValue(makeSale({
      advertiserId: null,
      placements: [makePlacement({ publishedAt: null, managedPost: {
        workspaceId: 'ws-1', telegramChannelId: 'channel-1', id: 'managed-post-1',
        telegramMessageIds: [], telegramScheduledMessageIds: ['81'],
        scheduledAt: new Date('2999-01-01T00:00:00.000Z'),
      } })],
    }));
    prisma.telegramAdSalePayment.findMany.mockResolvedValue([]);
    prisma.telegramAdSalePlacement.findMany.mockResolvedValue([stillLinkedPost]);
    telegramChannelsService.cancelScheduledManagedPost
      .mockRejectedValueOnce(new Error('Cancellation requires reconciliation'))
      .mockResolvedValueOnce('native-cancel-acked:fixture');
    telegramChannelsService.settleNativeCancellation.mockResolvedValue(outcome);

    if (outcome === 'REMOVED') {
      await expect(service.deleteSale('user-1', 'sale-1')).resolves.toMatchObject({ id: 'sale-1' });
      expect(prisma.telegramAdSale.delete).toHaveBeenCalled();
    } else {
      await expect(service.deleteSale('user-1', 'sale-1')).rejects.toMatchObject({ status: 409 });
      expect(telegramChannelsService.cancelScheduledManagedPost).toHaveBeenCalledTimes(1);
      expect(prisma.telegramAdSale.delete).not.toHaveBeenCalled();
    }
    expect(telegramChannelsService.settleNativeCancellation).toHaveBeenCalledWith('ws-1', 'managed-post-1', undefined);
  });

  it('consumes the native cancellation acknowledgement before deleting a sale', async () => {
    const { service, prisma, telegramChannelsService } =
      createFinancialReviewService();
    const claim = 'native-cancel-acked:fixture';
    prisma.telegramAdSale.findFirst.mockResolvedValue(
      makeSale({
        advertiserId: null,
        placements: [
          makePlacement({
            publishedAt: null,
            managedPost: {
              workspaceId: 'ws-1',
              telegramChannelId: 'channel-1',
              id: 'managed-post-1',
              telegramMessageIds: [],
              telegramScheduledMessageIds: ['81'],
            },
          }),
        ],
      }),
    );
    prisma.telegramAdSalePayment.findMany.mockResolvedValue([]);
    prisma.telegramAdSalePlacement.findMany.mockResolvedValue([stillLinkedPost]);
    telegramChannelsService.cancelScheduledManagedPost.mockResolvedValue(claim);
    prisma.telegramManagedPost.update.mockRejectedValueOnce(new Error('Claim changed'));

    // The failure is inside the transaction, so the sale stays.
    await expect(service.deleteSale('user-1', 'sale-1')).rejects.toThrow('Claim changed');
    expect(prisma.telegramManagedPost.deleteMany).not.toHaveBeenCalled();

    await expect(service.deleteSale('user-1', 'sale-1')).resolves.toMatchObject({ id: 'sale-1' });
    expect(prisma.telegramManagedPost.update).toHaveBeenLastCalledWith({
      where: { id: 'managed-post-1', workspaceId: 'ws-1', deliveryClaimOwner: claim },
      data: { deliveryClaimOwner: null, deliveryClaimExpiresAt: null },
    });
    expect(prisma.telegramManagedPost.deleteMany).toHaveBeenCalledWith({
      where: { workspaceId: 'ws-1', id: { in: ['managed-post-1'] }, adSalePlacements: { none: expect.anything() } },
    });
  });

  it('creates and links an advertiser when the client id is null but creation is requested', async () => {
    const { service, prisma } = createService();
    const advertiser = {
      id: 'advertiser-created',
      workspaceId: 'ws-1',
      displayName: 'Acme',
      companyName: null,
      telegramUsername: 'acme',
    };
    prisma.telegramAdvertiser.create.mockResolvedValue(advertiser);
    prisma.telegramAdvertiser.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(advertiser);
    prisma.telegramAdvertiserContact.create.mockResolvedValue({});
    prisma.telegramAdvertiserActivity.create.mockResolvedValue({});

    const result = await (service as any).resolveAdvertiserForSale(
      'ws-1',
      'user-1',
      {
        advertiserId: null,
        advertiserName: 'Acme',
        advertiserTelegram: '@acme',
        createAdvertiser: true,
      },
      'member-1',
    );

    expect(prisma.telegramAdvertiser.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        workspaceId: 'ws-1',
        displayName: 'Acme',
        telegramUsername: 'acme',
      }),
    });
    expect(result.id).toBe('advertiser-created');
  });

  it('links a newly created advertiser to their existing Telegram conversation', async () => {
    const { service, prisma } = createService();
    const advertiser = {
      id: 'advertiser-created',
      workspaceId: 'ws-1',
      displayName: 'Acme',
      companyName: null,
      telegramUsername: 'acme',
    };
    prisma.telegramAdvertiser.create.mockResolvedValue(advertiser);
    prisma.telegramAdvertiser.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(advertiser);
    prisma.telegramCrmPeer.findFirst
      .mockResolvedValueOnce({ telegramUserId: 'telegram-user-1' })
      .mockResolvedValueOnce(null);
    prisma.telegramCrmPeer.findUnique.mockResolvedValue({
      id: 'peer-1',
      contactId: null,
      username: 'acme',
    });
    prisma.telegramCrmPeer.update.mockResolvedValue({ id: 'peer-1' });
    prisma.telegramAdvertiserContact.create.mockResolvedValue({});
    prisma.telegramAdvertiserActivity.create.mockResolvedValue({});

    await (service as any).resolveAdvertiserForSale(
      'ws-1',
      'user-1',
      {
        advertiserId: null,
        advertiserName: 'Acme',
        advertiserTelegram: '@acme',
        createAdvertiser: true,
      },
      'member-1',
    );

    expect(prisma.telegramCrmPeer.update).toHaveBeenCalledWith({
      where: { id: 'peer-1' },
      data: { contactId: 'advertiser-created', username: 'acme' },
      select: { id: true, contactId: true, username: true },
    });
    expect(prisma.telegramCrmConversation.updateMany).toHaveBeenCalledWith({
      where: {
        workspaceId: 'ws-1',
        telegramCrmPeerId: 'peer-1',
        NOT: { contactId: 'advertiser-created' },
      },
      data: { contactId: 'advertiser-created' },
    });
  });

  it('creates a separate client when a deal supplies only a matching name', async () => {
    const { service, prisma } = createService();
    const established = { id: 'advertiser-new' };
    const hydrated = {
      ...established,
      workspaceId: 'ws-1',
      displayName: 'OnTheWay | Agency Owner',
    };
    prisma.telegramAdvertiser.create.mockResolvedValue(established);
    prisma.telegramAdvertiser.findFirst.mockResolvedValue(hydrated);

    await expect(
      (service as any).resolveAdvertiserForSale(
        'ws-1',
        'user-1',
        {
          advertiserId: null,
          advertiserName: 'ontheway | agency owner',
          createAdvertiser: true,
        },
        'member-1',
      ),
    ).resolves.toEqual(hydrated);

    expect(prisma.telegramAdvertiser.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ displayName: 'ontheway | agency owner' }) }));
  });

  it('serializes advertiser details, contacts, activities and tasks', async () => {
    const { service, prisma } = createService();
    const date = new Date('2026-08-07T10:00:00.000Z');
    prisma.telegramAdvertiser.findFirst.mockResolvedValue({
      id: 'advertiser-1',
      workspaceId: 'ws-1',
      stage: TelegramCrmContactStage.CUSTOMER,
      totalRevenueInPrimaryCurrency: decimal('1500.25'),
      averageOrderValueInPrimaryCurrency: decimal('250.05'),
      createdAt: date,
      updatedAt: date,
      contacts: [
        {
          id: 'contact-1',
          type: 'EMAIL',
          value: 'buyer@example.com',
          createdAt: date,
          updatedAt: date,
        },
      ],
      activities: [{ id: 'activity-1', occurredAt: date, createdAt: date }],
      tasks: [{ id: 'task-1', dueAt: date, createdAt: date, updatedAt: date }],
    });

    const result = await service.getAdvertiserDetails('user-1', 'advertiser-1');
    expect(JSON.parse(JSON.stringify(result))).toEqual(
      expect.objectContaining({
        id: 'advertiser-1',
        totalRevenueInPrimaryCurrency: '1500.25',
        averageOrderValueInPrimaryCurrency: '250.05',
        contacts: [
          expect.objectContaining({
            id: 'contact-1',
            value: 'buyer@example.com',
            createdAt: '2026-08-07T10:00:00.000Z',
          }),
        ],
        recentActivities: [
          expect.objectContaining({
            id: 'activity-1',
            occurredAt: '2026-08-07T10:00:00.000Z',
          }),
        ],
        openTasks: [
          expect.objectContaining({
            id: 'task-1',
            dueAt: '2026-08-07T10:00:00.000Z',
            remindAt: null,
          }),
        ],
      }),
    );
  });

  it('reuses the existing client when a Telegram username is submitted again', async () => {
    const { service, prisma } = createService();
    const existing = { id: 'advertiser-a20', telegramUsername: 'a20_admin' };
    jest
      .spyOn(service as any, 'mapAdvertiser')
      .mockImplementation((advertiser: unknown) => advertiser);
    prisma.telegramAdvertiser.findFirst.mockResolvedValue(existing);
    prisma.telegramAdvertiser.findUniqueOrThrow.mockResolvedValue(existing);

    await expect(
      service.createAdvertiser('user-1', {
        displayName: 'A20 admin',
        telegramUsername: '@A20_ADMIN',
      }),
    ).resolves.toEqual(existing);

    expect(prisma.telegramAdvertiser.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: 'ws-1',
          OR: expect.arrayContaining([
            {
              telegramUsername: {
                equals: 'a20_admin',
                mode: 'insensitive',
              },
            },
          ]),
        }),
      }),
    );
    expect(prisma.telegramAdvertiser.create).not.toHaveBeenCalled();
    expect(prisma.telegramAdvertiserActivity.create).not.toHaveBeenCalled();
  });

  it('rejects an unsupported sale origin', async () => {
    const dto = plainToInstance(CreateTelegramAdSaleDto, {
      advertiserName: 'Advertiser',
      settlementCurrency: 'USD',
      origin: 'UNKNOWN_MARKETPLACE',
    });

    const errors = await validate(dto);

    expect(errors).toEqual(
      expect.arrayContaining([expect.objectContaining({ property: 'origin' })]),
    );
  });

  it('excludes deletion retries until their persisted backoff is due', async () => {
    const { service, prisma } = createService();
    prisma.telegramAdSalePlacement.findMany.mockResolvedValue([]);

    await expect(service.processDueDeletionBatch()).resolves.toEqual({
      processed: 0,
      failed: 0,
    });

    expect(prisma.telegramAdSalePlacement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: expect.arrayContaining([
            { lastDeletionAttemptAt: null },
            expect.objectContaining({
              lastDeletionAttemptAt: expect.any(Object),
            }),
          ]),
        }),
      }),
    );
  });

  it('rearms due deletions when publishing creates an earlier delete time', async () => {
    const { service, prisma, telegramChannelsService } = createService();
    const publishedAt = new Date('2026-08-19T08:00:00.000Z');
    const placement = makePlacement({
      managedPostId: 'managed-post-1',
      status: TelegramAdPlacementStatus.SCHEDULED,
      plannedDeleteAt: new Date('2026-08-25T08:00:00.000Z'),
    });
    prisma.telegramAdSalePlacement.findFirst.mockResolvedValue(placement);
    telegramChannelsService.publishManagedPostNow.mockResolvedValue({
      publishedAt,
    });
    prisma.telegramAdSalePlacement.update.mockResolvedValue(
      makePlacement({
        ...placement,
        status: TelegramAdPlacementStatus.PUBLISHED,
        publishedAt,
        plannedDeleteAt: new Date('2026-08-20T08:10:00.000Z'),
      }),
    );
    const wake = jest.fn();
    scheduledTaskWakeNotifier.on('changed', wake);
    try {
      await service.publishPlacement('user-1', 'sale-1', placement.id, {});
    } finally {
      scheduledTaskWakeNotifier.off('changed', wake);
    }

    expect(prisma.telegramAdSalePlacement.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          plannedDeleteAt: new Date('2026-08-20T08:00:00.000Z'),
        }),
      }),
    );
    expect(wake).toHaveBeenCalledWith('telegram_ad_sales.due_deletions');
  });

  it('schedules every future placement without publishing up to a minute early', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-08-27T07:30:00.000Z'));
    const { service, prisma, botConfirmation } = createService();
    botConfirmation.sendScheduledOnce.mockImplementation(() => new Promise(() => {}));
    const placements = [
      makePlacement({
        id: 'placement-1',
        managedPostId: 'post-1',
        scheduledAt: new Date('2026-08-27T07:30:30.000Z'),
      }),
      makePlacement({
        id: 'placement-2',
        telegramChannelId: 'channel-2',
        managedPostId: 'post-2',
        scheduledAt: new Date('2026-08-27T07:30:30.000Z'),
      }),
    ];
    jest
      .spyOn(service as never, 'getSaleDetails' as never)
      .mockResolvedValue(makeSale({ placements }) as never);
    const publish = jest.spyOn(service, 'publishPlacement').mockImplementation(
      async (_userId, _saleId, placementId) =>
        ({
          status: TelegramAdPlacementStatus.PUBLISHED,
          scheduledAt: placements.find((item) => item.id === placementId)
            ?.scheduledAt,
        }) as never,
    );
    const schedule = jest
      .spyOn(service, 'schedulePlacement')
      .mockImplementation(
        async (_userId, _saleId, placementId) =>
          ({
            status: TelegramAdPlacementStatus.SCHEDULED,
            scheduledAt: placements.find((item) => item.id === placementId)
              ?.scheduledAt,
          }) as never,
      );

    const result = await service.scheduleSale('user-1', 'sale-1', {});

    expect(publish).not.toHaveBeenCalled();
    expect(schedule).toHaveBeenCalledTimes(2);
    expect(botConfirmation.sendScheduledOnce).toHaveBeenCalledTimes(1);
    expect(result.results).toEqual([
      expect.objectContaining({ placementId: 'placement-1', success: true }),
      expect.objectContaining({ placementId: 'placement-2', success: true }),
    ]);
    jest.useRealTimers();
  });

  it('persists deletion failure backoff before rearming the due scheduler', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-08-19T10:00:00.000Z'));
    const { service, prisma } = createService();
    prisma.telegramAdSalePlacement.findMany.mockResolvedValue([
      {
        id: 'placement-1',
        workspaceId: 'ws-1',
        scheduledAt: new Date('2026-08-18T08:00:00.000Z'),
        publishedAt: new Date('2026-08-18T08:00:00.000Z'),
        plannedDeleteAt: new Date('2026-08-19T09:00:00.000Z'),
        deleteAfterHoursSnapshot: 24,
        isPermanentSnapshot: false,
      },
    ]);
    jest
      .spyOn(service as any, 'deletePublishedPlacement')
      .mockRejectedValue(new Error('Telegram unavailable'));
    prisma.telegramAdSalePlacement.updateMany.mockResolvedValue({ count: 1 });
    const wake = jest.fn();
    scheduledTaskWakeNotifier.on('changed', wake);
    try {
      await expect(service.processDueDeletionBatch()).resolves.toEqual({
        processed: 0,
        failed: 1,
      });
    } finally {
      scheduledTaskWakeNotifier.off('changed', wake);
    }

    expect(prisma.telegramAdSalePlacement.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        id: 'placement-1',
        workspaceId: 'ws-1',
      }),
      data: {
        lastDeletionAttemptAt: new Date('2026-08-19T10:00:00.000Z'),
        lastDeletionError: 'Telegram unavailable',
      },
    });
    expect(wake).toHaveBeenCalledWith('telegram_ad_sales.due_deletions');
  });

  it('deletes once the format duration plus its one-hour safety margin has elapsed', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-08-28T08:31:00.000Z'));
    const { service, prisma } = createService();
    prisma.telegramAdSalePlacement.findMany.mockResolvedValue([
      {
        id: 'placement-1',
        workspaceId: 'ws-1',
        scheduledAt: new Date('2026-08-27T07:30:00.000Z'),
        publishedAt: new Date('2026-08-27T07:31:00.000Z'),
        plannedDeleteAt: new Date('2026-08-28T08:31:00.000Z'),
        deleteAfterHoursSnapshot: 24,
        isPermanentSnapshot: false,
      },
    ]);
    prisma.telegramAdSalePlacement.update.mockResolvedValue({});
    const remove = jest
      .spyOn(service as any, 'deletePublishedPlacement')
      .mockResolvedValue({});

    await expect(service.processDueDeletionBatch()).resolves.toEqual({
      processed: 1,
      failed: 0,
    });

    expect(remove).toHaveBeenCalledWith('ws-1', 'placement-1', {
      notifyScheduler: false,
      dueAt: new Date('2026-08-28T08:31:00.000Z'),
    });
  });

  it('deletes a Bot API placement through the connected source token resolver', async () => {
    const {
      service,
      prisma,
      sourceAccessService,
      telegramChannelAccessService,
      telegramBotApiClient,
    } = createService();
    prisma.telegramAdSalePlacement.findFirst.mockResolvedValue(
      makePlacement({
        status: TelegramAdPlacementStatus.PUBLISHED,
        publishedAt: new Date(),
        managedPost: {
          workspaceId: 'ws-1',
          telegramChannelId: 'channel-1',
          id: 'managed-post-1',
          telegramMessageIds: ['42'],
          telegramIdVerificationStatus: 'VERIFIED',
          sourceType: 'BOT',
          sourceId: 'system-bot',
          publishedAt: new Date(),
        },
        telegramChannel: {
          telegramChatId: '-100123',
          username: 'channel',
        },
      }),
    );
    jest.spyOn(service as any, 'reconcilePlacementMetrics').mockResolvedValue({
      actualViews24h: 10,
      actualViews48h: 10,
      actualViewsFinal: 10,
      actualReactionsFinal: 1,
      actualCpm: decimal(10),
    });
    jest.spyOn(service as any, 'getSaleDetails').mockResolvedValue(makeSale());
    sourceAccessService.sourcesForChannel.mockResolvedValue([
      {
        sourceType: 'BOT',
        sourceId: 'system-bot',
        permissions: { canDeleteMessages: true },
      },
    ]);
    telegramChannelAccessService.botTokenForSource.mockResolvedValue(
      'connected-token',
    );

    await (service as any).deletePublishedPlacement('ws-1', 'placement-1');

    expect(telegramChannelAccessService.botTokenForSource).toHaveBeenCalledWith(
      'ws-1',
      'system-bot',
    );
    expect(telegramBotApiClient.deleteMessage).toHaveBeenCalledWith(
      'connected-token',
      { chat_id: '-100123', message_id: 42 },
    );
    expect(prisma.telegramBotRuntimeInstance.findFirst).not.toHaveBeenCalled();
  });

  it('completes an expired Bot API placement when Telegram says the post is already absent', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-08-27T18:05:00.000Z'));
    const {
      service,
      prisma,
      sourceAccessService,
      telegramChannelAccessService,
      telegramBotApiClient,
    } = createService();
    prisma.telegramAdSalePlacement.findFirst.mockResolvedValue(
      makePlacement({
        status: TelegramAdPlacementStatus.PUBLISHED,
        publishedAt: new Date('2026-08-25T17:00:00.000Z'),
        plannedDeleteAt: new Date('2026-08-27T18:00:00.000Z'),
        managedPost: {
          workspaceId: 'ws-1',
          telegramChannelId: 'channel-1',
          id: 'managed-post-1',
          telegramMessageIds: ['42'],
          telegramIdVerificationStatus: 'VERIFIED',
          sourceType: 'BOT',
          sourceId: 'system-bot',
          publishedAt: new Date('2026-08-25T17:00:00.000Z'),
          group: { isSystem: true, systemKey: 'ADVERTISE' },
        },
        telegramChannel: {
          telegramChatId: '-100123',
          username: 'channel',
        },
      }),
    );
    jest.spyOn(service as any, 'reconcilePlacementMetrics').mockResolvedValue({
      actualViews24h: 740,
      actualViews48h: 740,
      actualViewsFinal: 740,
      actualReactionsFinal: 4,
      actualCpm: decimal(10),
    });
    jest.spyOn(service as any, 'getSaleDetails').mockResolvedValue(makeSale());
    sourceAccessService.sourcesForChannel.mockResolvedValue([
      {
        sourceType: 'BOT',
        sourceId: 'system-bot',
        permissions: { canDeleteMessages: true },
      },
    ]);
    telegramChannelAccessService.botTokenForSource.mockResolvedValue(
      'connected-token',
    );
    telegramBotApiClient.deleteMessage.mockRejectedValue(
      new Error('Bad Request: message to delete not found'),
    );

    await expect(
      (service as any).deletePublishedPlacement('ws-1', 'placement-1'),
    ).resolves.toBeDefined();

    expect(prisma.telegramAdSalePlacement.update).toHaveBeenCalledWith({
      where: { id: 'placement-1' },
      data: expect.objectContaining({
        deletedAt: new Date('2026-08-27T18:05:00.000Z'),
        status: TelegramAdPlacementStatus.COMPLETED,
        completedAt: new Date('2026-08-27T18:05:00.000Z'),
        lastDeletionError: null,
      }),
    });
    expect(prisma.telegramManagedPost.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'PUBLISHED',
          telegramRemoteStatus: 'AUTO_DELETED',
          scheduledAt: null,
          lastError: null,
        }),
      }),
    );
  });

  it('completes a due legacy placement from its linked Telegram post when the managed shell has no ids', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-08-28T18:05:00.000Z'));
    const {
      service,
      prisma,
      sourceAccessService,
      telegramChannelAccessService,
      telegramBotApiClient,
    } = createService();
    prisma.telegramAdSalePlacement.findMany.mockResolvedValue([
      {
        id: 'legacy-placement',
        workspaceId: 'ws-1',
        scheduledAt: new Date('2026-08-26T17:00:00.000Z'),
        publishedAt: new Date('2026-08-26T17:00:00.000Z'),
        plannedDeleteAt: new Date('2026-08-27T18:00:00.000Z'),
        deleteAfterHoursSnapshot: 24,
        isPermanentSnapshot: false,
      },
    ]);
    prisma.telegramAdSalePlacement.findFirst.mockResolvedValue(
      makePlacement({
        id: 'legacy-placement',
        status: TelegramAdPlacementStatus.PUBLISHED,
        publishedAt: new Date('2026-08-26T17:00:00.000Z'),
        plannedDeleteAt: new Date('2026-08-27T18:00:00.000Z'),
        managedPost: {
          workspaceId: 'ws-1',
          telegramChannelId: 'channel-1',
          id: 'legacy-managed-shell',
          telegramMessageIds: [],
          telegramIdVerificationStatus: 'UNVERIFIED',
          sourceType: 'BOT',
          sourceId: 'system-bot',
          publishedAt: null,
        },
        telegramPost: {
          workspaceId: 'ws-1',
          telegramChannelId: 'channel-1',
          id: 'telegram-post-8411',
          telegramMessageId: '8411',
        },
        telegramChannel: {
          telegramChatId: '-100123',
          username: 'channel',
        },
      }),
    );
    jest.spyOn(service as any, 'reconcilePlacementMetrics').mockResolvedValue({
      actualViews24h: 740,
      actualViews48h: 740,
      actualViewsFinal: 740,
      actualReactionsFinal: 4,
      actualCpm: decimal(10),
    });
    jest.spyOn(service as any, 'getSaleDetails').mockResolvedValue(makeSale());
    sourceAccessService.sourcesForChannel.mockResolvedValue([
      {
        sourceType: 'BOT',
        sourceId: 'system-bot',
        permissions: { canDeleteMessages: true },
      },
    ]);
    telegramChannelAccessService.botTokenForSource.mockResolvedValue(
      'connected-token',
    );
    telegramBotApiClient.deleteMessage.mockRejectedValue(
      new Error('Bad Request: message to delete not found'),
    );

    await expect(service.processDueDeletionBatch()).resolves.toEqual({
      processed: 1,
      failed: 0,
    });

    expect(telegramBotApiClient.deleteMessage).toHaveBeenCalledWith(
      'connected-token',
      { chat_id: '-100123', message_id: 8411 },
    );
    expect(prisma.telegramAdSalePlacement.update).toHaveBeenCalledWith({
      where: { id: 'legacy-placement' },
      data: expect.objectContaining({
        status: TelegramAdPlacementStatus.COMPLETED,
        deletedAt: new Date('2026-08-28T18:05:00.000Z'),
        lastDeletionError: null,
      }),
    });
  });

  it('falls back to MTProto when Bot API cannot access the channel', async () => {
    const {
      service,
      prisma,
      sourceAccessService,
      telegramChannelAccessService,
      telegramBotApiClient,
      mtprotoClient,
      encryptionService,
    } = createService();
    const telegramChannel = {
      telegramChatId: '3976683330',
      username: null,
      telegramAccessHash: 'access-hash',
    };
    prisma.telegramAdSalePlacement.findFirst.mockResolvedValue(
      makePlacement({
        status: TelegramAdPlacementStatus.PUBLISHED,
        publishedAt: new Date(),
        managedPost: {
          workspaceId: 'ws-1',
          telegramChannelId: 'channel-1',
          id: 'managed-post-1',
          telegramMessageIds: ['86'],
          telegramIdVerificationStatus: 'VERIFIED',
          sourceType: 'BOT',
          sourceId: 'system-bot',
          publishedAt: new Date(),
        },
        telegramChannel,
      }),
    );
    jest.spyOn(service as any, 'reconcilePlacementMetrics').mockResolvedValue({
      actualViews24h: 10,
      actualViews48h: 10,
      actualViewsFinal: 10,
      actualReactionsFinal: 1,
      actualCpm: decimal(10),
    });
    jest.spyOn(service as any, 'getSaleDetails').mockResolvedValue(makeSale());
    sourceAccessService.sourcesForChannel.mockResolvedValue([
      {
        sourceType: 'BOT',
        sourceId: 'system-bot',
        permissions: { canDeleteMessages: true },
      },
      {
        sourceType: 'MTPROTO',
        sourceId: 'account-1',
        permissions: { canDeleteMessages: true },
      },
    ]);
    telegramChannelAccessService.botTokenForSource.mockResolvedValue(
      'connected-token',
    );
    telegramBotApiClient.deleteMessage.mockRejectedValue(
      new Error('Bad Request: chat not found'),
    );
    prisma.telegramUserAccountIntegration.findFirst.mockResolvedValue({
      id: 'account-1',
      apiId: 123,
      apiHashEncrypted: 'api-hash',
      apiHashIv: 'api-hash-iv',
      apiHashAuthTag: 'api-hash-tag',
      sessionEncrypted: 'session',
      sessionIv: 'session-iv',
      sessionAuthTag: 'session-tag',
    });
    encryptionService.decrypt
      .mockReturnValueOnce('decrypted-api-hash')
      .mockReturnValueOnce('decrypted-session');

    await (service as any).deletePublishedPlacement('ws-1', 'placement-1');

    expect(mtprotoClient.deletePublishedMessages).toHaveBeenCalledWith({
      keep: expect.any(Function),
      apiId: 123,
      apiHash: 'decrypted-api-hash',
      session: 'decrypted-session',
      channel: telegramChannel,
      messageIds: ['86'],
    });
  });

  it('recreates legacy MTProto scheduled ad posts through Bot API', async () => {
    const { service, telegramChannelsService, telegramChannelAccessService } =
      createService();
    const sale = makeSale({
      placements: [
        makePlacement({
          id: 'placement-1',
          status: TelegramAdPlacementStatus.SCHEDULED,
          scheduledAt: new Date('2026-08-28T13:30:00.000Z'),
          managedPost: {
            id: 'managed-post-1',
            sourceType: 'MTPROTO',
            telegramScheduledMessageIds: ['123'],
          },
        }),
      ],
    });
    jest.spyOn(service as any, 'getSaleDetails').mockResolvedValue(sale);
    jest.spyOn(service, 'getSale').mockResolvedValue(sale);
    telegramChannelAccessService.checkProductionBotPublishingAccess.mockResolvedValue(
      { canPublishWithInlineButtons: true },
    );

    await service.recreateScheduledPostsViaBot('user-1', 'sale-1');

    expect(
      telegramChannelAccessService.checkProductionBotPublishingAccess,
    ).toHaveBeenCalledWith('user-1', 'channel-1');
    expect(
      telegramChannelsService.returnManagedPostToDraft,
    ).toHaveBeenCalledWith('user-1', 'channel-1', 'managed-post-1');
    expect(telegramChannelsService.scheduleManagedPost).toHaveBeenCalledWith(
      'user-1',
      'channel-1',
      'managed-post-1',
      { scheduledAt: '2026-08-28T13:30:00.000Z' },
    );
  });

  it('deletes unpublished managed posts and clears their placement links without cancelling the sale', async () => {
    const { service, prisma, telegramChannelsService } = createService();
    const sale = makeSale({
      status: TelegramAdSaleStatus.IN_PROGRESS,
      placements: [
        makePlacement({
          id: 'placement-scheduled',
          status: TelegramAdPlacementStatus.SCHEDULED,
          managedPostId: 'managed-post-1',
          managedPost: {
            workspaceId: 'ws-1',
            telegramChannelId: 'channel-1',
            id: 'managed-post-1',
            status: TelegramManagedPostStatus.SCHEDULED,
          },
        }),
        makePlacement({
          id: 'placement-reserved',
          status: TelegramAdPlacementStatus.RESERVED,
          managedPost: null,
        }),
        makePlacement({
          id: 'placement-previously-cancelled',
          status: TelegramAdPlacementStatus.CANCELLED,
          managedPostId: 'managed-post-legacy',
          managedPost: {
            workspaceId: 'ws-1',
            telegramChannelId: 'channel-1',
            id: 'managed-post-legacy',
            status: TelegramManagedPostStatus.DRAFT,
          },
        }),
        makePlacement({
          id: 'placement-published',
          status: TelegramAdPlacementStatus.PUBLISHED,
          managedPost: {
            id: 'managed-post-published',
            status: TelegramManagedPostStatus.PUBLISHED,
          },
        }),
      ],
    });
    jest.spyOn(service as any, 'getSaleDetails').mockResolvedValue(sale);
    jest.spyOn(service, 'getSale').mockResolvedValue(sale);

    prisma.telegramAdSalePlacement.findFirst.mockImplementation(({ where }: any) =>
      Promise.resolve(sale.placements.find((item: any) => item.id === where.id && !where.OR) ?? null),
    );
    prisma.telegramAdSalePlacement.updateMany.mockResolvedValue({ count: 1 });
    const onProgress = jest.fn();
    await service.cancelSalePublications('user-1', 'sale-1', onProgress);

    expect(telegramChannelsService.deleteManagedPost).toHaveBeenCalledWith(
      'user-1',
      'channel-1',
      'managed-post-1',
      { onlyUnpublished: true },
    );
    expect(telegramChannelsService.deleteManagedPost).toHaveBeenCalledWith(
      'user-1',
      'channel-1',
      'managed-post-legacy',
      { onlyUnpublished: true },
    );
    expect(prisma.telegramAdSalePlacement.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'placement-scheduled',
        }),
        data: {
          status: TelegramAdPlacementStatus.CANCELLED,
          managedPostId: null,
          scheduledManagedAt: null,
        },
      }),
    );
    expect(prisma.telegramAdSalePlacement.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'placement-reserved' }),
      }),
    );
    expect(prisma.telegramAdSale.update).not.toHaveBeenCalled();
    expect(onProgress).toHaveBeenCalledWith(
      expect.objectContaining({
        placementId: 'placement-scheduled',
        state: 'DELETING',
        message: expect.stringContaining('Deleting'),
      }),
      0,
      3,
    );
    expect(onProgress).toHaveBeenCalledWith(
      expect.objectContaining({
        placementId: 'placement-scheduled',
        state: 'DELETED',
      }),
      1,
      3,
    );
  });

  it('accepts analytics from/to aliases with whitelist validation and maps them into the range', async () => {
    const dto = plainToInstance(TelegramAdAnalyticsQueryDto, {
      from: '2026-08-01T00:00:00.000Z',
      to: '2026-08-07T23:59:59.000Z',
      timezone: 'UTC',
      networkId: 'network-1',
    });

    const errors = await validate(dto, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });

    expect(errors).toHaveLength(0);
    const { service } = createService();
    const range = (service as any).analyticsRange(dto);
    expect(range.from.toISOString()).toBe('2026-08-01T00:00:00.000Z');
    expect(range.to.toISOString()).toBe('2026-08-07T23:59:59.000Z');
    expect(dto.networkId).toBe('network-1');

    const alertsDto = plainToInstance(TelegramAdAlertsQueryDto, {
      dateFrom: '2026-08-01T00:00:00.000Z',
      dateTo: '2026-08-07T23:59:59.000Z',
      networkId: 'network-1',
    });

    await expect(
      validate(alertsDto, { whitelist: true, forbidNonWhitelisted: true }),
    ).resolves.toHaveLength(0);
  });

  it('accepts comma-separated analytics channel ids under whitelist validation', async () => {
    const dto = plainToInstance(TelegramAdAnalyticsSeriesQueryDto, {
      dateFrom: '2026-08-01T00:00:00.000Z',
      dateTo: '2026-08-07T23:59:59.000Z',
      channelIds: 'channel-1, channel-2',
    });

    const errors = await validate(dto, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });

    expect(errors).toHaveLength(0);
    expect(dto.channelIds).toEqual(['channel-1', 'channel-2']);
  });

  it('enforces workspace isolation for channel products', async () => {
    const { service, prisma } = createService();
    prisma.telegramChannel.findFirst.mockResolvedValue(null);

    await expect(
      service.listChannelProducts('user-1', 'channel-1'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('returns the active channel setup as one read model', async () => {
    const { service } = createService();
    const baseline = { channelId: 'channel-1', pricing: {} };
    const policy = { telegramChannelId: 'channel-1' };
    const products = [{ id: 'product-1', telegramChannelId: 'channel-1' }];
    jest
      .spyOn(service, 'getChannelBaseline')
      .mockResolvedValue(baseline as any);
    jest.spyOn(service, 'getPolicy').mockResolvedValue(policy as any);
    jest
      .spyOn(service, 'listChannelProducts')
      .mockResolvedValue(products as any);

    await expect(
      service.getChannelSetup('user-1', 'channel-1'),
    ).resolves.toEqual({
      baseline,
      policy,
      products,
    });
  });

  it('accepts an agreed price below the suggested minimum without a reason', async () => {
    const { service, prisma } = createService();
    prisma.telegramAdSalePlacement.findFirst.mockResolvedValue(
      makePlacement({
        agreedPrice: decimal(100),
        minimumPrice: decimal(120),
        manualPriceReason: null,
      }),
    );
    prisma.telegramAdSalePlacement.update.mockResolvedValue(
      makePlacement({ agreedPrice: decimal(90), minimumPrice: decimal(120) }),
    );

    const result = await service.updatePlacement(
      'user-1',
      'sale-1',
      'placement-1',
      { agreedPrice: 90 },
    );

    expect(prisma.telegramAdSalePlacement.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ agreedPrice: decimal(90) }),
      }),
    );
    expect(result.warnings).toContainEqual(
      expect.objectContaining({ code: 'UNDER_MINIMUM_PRICE' }),
    );
  });

  it('rejects funded placement currency changes and reductions below allocated cash before scheduling', async () => {
    const { service, prisma, telegramChannelsService } =
      createFinancialReviewService();
    prisma.telegramAdSalePlacement.findFirst.mockResolvedValue(
      makePlacement({ agreedPrice: decimal(200) }),
    );
    prisma.telegramAdSalePaymentAllocation.findMany.mockResolvedValue([
      { amount: decimal(150), currency: 'USD' },
    ]);
    await expect(
      service.updatePlacement('user-1', 'sale-1', 'placement-1', {
        agreedPrice: 149,
        scheduledAt: '2026-08-03T09:00:00Z',
      }),
    ).rejects.toThrow('Agreed placement price cannot be lower');
    await expect(
      service.updatePlacement('user-1', 'sale-1', 'placement-1', {
        currency: 'EUR',
      }),
    ).rejects.toThrow('Cannot change the currency of a funded placement');
    expect(prisma.telegramAdSalePlacement.update).not.toHaveBeenCalled();
    expect(telegramChannelsService.scheduleManagedPost).not.toHaveBeenCalled();
  });

  it('rejects lowering placement price if an allocation arrives after preflight', async () => {
    const { service, prisma } = createFinancialReviewService();
    prisma.telegramAdSalePlacement.findFirst.mockResolvedValue(
      makePlacement({ agreedPrice: decimal(200) }),
    );
    prisma.telegramAdSalePaymentAllocation.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ amount: decimal(150), currency: 'USD' }]);
    await expect(
      service.updatePlacement('user-1', 'sale-1', 'placement-1', {
        agreedPrice: 149,
      }),
    ).rejects.toThrow('Agreed placement price cannot be lower');
    expect(prisma.telegramAdSalePlacement.update).not.toHaveBeenCalled();
  });

  it('allows unrelated edits on a legacy placement already below minimum', async () => {
    const { service, prisma } = createService();
    prisma.telegramAdSalePlacement.findFirst.mockResolvedValue(
      makePlacement({
        agreedPrice: decimal(100),
        minimumPrice: decimal(120),
        manualPriceReason: null,
      }),
    );
    prisma.telegramAdSalePlacement.update.mockResolvedValue(
      makePlacement({ agreedPrice: decimal(100), minimumPrice: decimal(120) }),
    );

    await expect(
      service.updatePlacement('user-1', 'sale-1', 'placement-1', {
        agreedPrice: 100,
        minimumPrice: 120,
      }),
    ).resolves.toBeDefined();
  });

  it('rejects concurrent-sensitive price and managed schedule changes before remote scheduling', async () => {
    const { service, prisma, telegramChannelsService } =
      createFinancialReviewService();
    const scheduledAt = new Date('2099-08-25T12:00:00.000Z');
    prisma.telegramAdSalePlacement.findFirst.mockResolvedValue(
      makePlacement({
        status: TelegramAdPlacementStatus.SCHEDULED,
        managedPostId: 'managed-post-1',
        managedPost: {
          workspaceId: 'ws-1',
          telegramChannelId: 'channel-1',
          status: TelegramManagedPostStatus.SCHEDULED,
          scheduledAt,
        },
        scheduledAt,
      }),
    );
    await expect(
      service.updatePlacement('user-1', 'sale-1', 'placement-1', {
        agreedPrice: 240,
        scheduledAt: '2099-08-26T12:00:00.000Z',
      }),
    ).rejects.toThrow(/separat/i);
    expect(telegramChannelsService.scheduleManagedPost).not.toHaveBeenCalled();
    expect(prisma.telegramAdSalePlacement.update).not.toHaveBeenCalled();
  });

  it('reschedules the linked managed post when its schedule differs from the placement', async () => {
    const { service, prisma, telegramChannelsService } = createService();
    const next = new Date('2099-08-25T12:00:00.000Z');
    const current = makePlacement({
      // Older sales can have a reserved placement even though its managed post
      // was scheduled. The managed post remains the source of truth here.
      status: TelegramAdPlacementStatus.RESERVED,
      managedPostId: 'managed-post-1',
      managedPost: {
        workspaceId: 'ws-1',
        telegramChannelId: 'channel-1',
        status: TelegramManagedPostStatus.SCHEDULED,
        scheduledAt: new Date('2099-08-25T10:00:00.000Z'),
      },
      scheduledAt: next,
    });
    prisma.telegramAdSalePlacement.findFirst.mockResolvedValue(current);
    prisma.telegramAdSalePlacement.update.mockResolvedValue(
      makePlacement({
        ...current,
        scheduledAt: next,
        scheduledManagedAt: next,
      }),
    );

    await service.updatePlacement('user-1', 'sale-1', 'placement-1', {
      scheduledAt: next.toISOString(),
    });

    expect(telegramChannelsService.scheduleManagedPost).toHaveBeenCalledWith(
      'user-1',
      'channel-1',
      'managed-post-1',
      { scheduledAt: next.toISOString() },
    );
    expect(prisma.telegramAdSalePlacement.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          scheduledAt: next,
          scheduledManagedAt: next,
        }),
      }),
    );
  });

  it('changes only the format of a scheduled ad: its schedule, price and post text stay', async () => {
    const { service, prisma, telegramChannelsService } = createService();
    const scheduledAt = new Date('2099-08-25T12:00:00.000Z');
    const current = makePlacement({
      status: TelegramAdPlacementStatus.SCHEDULED,
      managedPostId: 'managed-post-1',
      managedPost: { workspaceId: 'ws-1', telegramChannelId: 'channel-1', status: TelegramManagedPostStatus.SCHEDULED, scheduledAt },
      scheduledAt,
      telegramAdProductId: 'format-24',
    });
    prisma.telegramAdSalePlacement.findFirst.mockResolvedValue(current);
    prisma.telegramAdProduct.findFirst.mockResolvedValue({
      id: 'format-48', name: '1/48', topDurationMinutes: 60, feedDurationHours: 48,
      deleteAfterHours: 48, isPermanent: false, defaultFixedPrice: decimal(999),
    });
    // The preflight and sold-removal reads see no further post to update;
    // the middle read locks the placement for the format change.
    prisma.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([current]).mockResolvedValueOnce([]);
    prisma.$executeRaw.mockResolvedValue(1);
    prisma.telegramAdSalePlacement.update.mockResolvedValue(current);

    await service.updatePlacement('user-1', 'sale-1', 'placement-1', {
      telegramAdProductId: 'format-48',
      topDurationMinutes: 120,
    });

    expect(telegramChannelsService.scheduleManagedPost).not.toHaveBeenCalled();
    expect(prisma.telegramAdSalePlacement.update).toHaveBeenCalledWith({
      where: { id: 'placement-1' },
      data: {
        telegramAdProductId: 'format-48',
        topDurationMinutesSnapshot: 120,
        feedDurationHoursSnapshot: 48,
        deleteAfterHoursSnapshot: 48,
        isPermanentSnapshot: false,
      },
    });
    // The post's own removal time follows in the same transaction.
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
    expect(prisma.$executeRaw.mock.calls[0]).toContain(48);
  });

  it('says that the format is saved and the time is not when Telegram refuses the new time', async () => {
    const { service, prisma, telegramChannelsService } = createService();
    const current = makePlacement({
      status: TelegramAdPlacementStatus.SCHEDULED,
      managedPostId: 'managed-post-1',
      scheduledAt: new Date('2099-08-25T12:00:00.000Z'),
      telegramAdProductId: 'format-24',
    });
    prisma.telegramAdSalePlacement.findFirst.mockResolvedValue(current);
    prisma.telegramAdProduct.findFirst.mockResolvedValue({ id: 'format-48', name: '1/48' });
    prisma.telegramAdSalePlacement.update.mockResolvedValue(current);
    prisma.$queryRaw.mockResolvedValue([current]);
    prisma.$executeRaw.mockResolvedValue(1);
    const refusal = new BadRequestException('Too many scheduled messages');
    telegramChannelsService.scheduleManagedPost.mockRejectedValue(refusal);
    const scheduledAt = '2099-08-26T12:00:00.000Z';

    const error: unknown = await service
      .updatePlacement('user-1', 'sale-1', 'placement-1', { telegramAdProductId: 'format-48', scheduledAt })
      .catch((cause: unknown) => cause);
    expect(error).toMatchObject({
      status: 400,
      response: { code: 'AD_FORMAT_SAVED_TIME_KEPT', params: { reason: 'Too many scheduled messages', placementId: 'placement-1' } },
    });
    // Only the format was written.
    expect(prisma.telegramAdSalePlacement.update).toHaveBeenCalledTimes(1);
    expect(prisma.telegramAdSalePlacement.update.mock.calls[0][0].data).not.toHaveProperty('scheduledAt');

    // Without a change of the format the refusal stays as it is.
    await expect(
      service.updatePlacement('user-1', 'sale-1', 'placement-1', { scheduledAt }),
    ).rejects.toBe(refusal);
  });

  it('never moves the post in Telegram for a format-only edit, although the form sends the time', async () => {
    const { service, prisma, telegramChannelsService } = createService();
    const scheduledAt = new Date('2099-08-25T12:00:00.000Z');
    const current = makePlacement({
      status: TelegramAdPlacementStatus.SCHEDULED,
      managedPostId: 'managed-post-1',
      // The post and the placement disagree about the time.
      managedPost: { status: TelegramManagedPostStatus.SCHEDULED, scheduledAt: new Date('2099-08-25T10:00:00.000Z') },
      scheduledAt,
      telegramAdProductId: 'format-24',
    });
    prisma.telegramAdSalePlacement.findFirst.mockResolvedValue(current);
    prisma.telegramAdProduct.findFirst.mockResolvedValue({ id: 'format-48', name: '1/48' });
    prisma.$queryRaw.mockResolvedValue([current]);
    prisma.$executeRaw.mockResolvedValue(1);
    prisma.telegramAdSalePlacement.update.mockResolvedValue(current);

    await service.updatePlacement('user-1', 'sale-1', 'placement-1', {
      telegramAdProductId: 'format-48',
      scheduledAt: scheduledAt.toISOString(),
    });

    expect(telegramChannelsService.scheduleManagedPost).not.toHaveBeenCalled();
    expect(prisma.telegramAdSalePlacement.update).toHaveBeenCalledTimes(1);
  });

  it('saves the format before it moves the post to a new time, and moves nothing when the format is refused', async () => {
    const { service, prisma, telegramChannelsService } = createService();
    const current = makePlacement({
      status: TelegramAdPlacementStatus.SCHEDULED,
      managedPostId: 'managed-post-1',
      scheduledAt: new Date('2099-08-25T12:00:00.000Z'),
      telegramAdProductId: 'format-24',
    });
    prisma.telegramAdSalePlacement.findFirst.mockResolvedValue(current);
    prisma.telegramAdProduct.findFirst.mockResolvedValue({ id: 'format-48', name: '1/48' });
    prisma.telegramAdSalePlacement.update.mockResolvedValue(current);
    prisma.$queryRaw.mockResolvedValue([current]);
    const edit = () => service.updatePlacement('user-1', 'sale-1', 'placement-1', {
      telegramAdProductId: 'format-48',
      scheduledAt: '2099-08-26T12:00:00.000Z',
    });

    // The post is being sent.
    prisma.$executeRaw.mockResolvedValue(0);
    await expect(edit()).rejects.toThrow('before the ad is published');
    expect(telegramChannelsService.scheduleManagedPost).not.toHaveBeenCalled();
    expect(prisma.telegramAdSalePlacement.update).not.toHaveBeenCalled();

    prisma.$executeRaw.mockResolvedValue(1);
    await edit();
    const [formatSaved, timeSaved] = prisma.telegramAdSalePlacement.update.mock.invocationCallOrder;
    const [moved] = telegramChannelsService.scheduleManagedPost.mock.invocationCallOrder;
    expect(formatSaved).toBeLessThan(moved);
    expect(moved).toBeLessThan(timeSaved);
  });

  it.each([
    ['managedPostId', 'telegramManagedPost', 'Managed post not found'],
    ['telegramPostId', 'telegramPost', 'Telegram post not found'],
  ] as const)('refuses a %s of another workspace or channel', async (field, model, message) => {
    const { service, prisma } = createService();
    prisma.telegramAdSalePlacement.findFirst.mockResolvedValue(makePlacement());
    const { findFirst } = (prisma as unknown as Record<string, { findFirst: jest.Mock }>)[model];
    findFirst.mockResolvedValue(null);

    await expect(
      service.updatePlacement('user-1', 'sale-1', 'placement-1', { [field]: 'foreign' }),
    ).rejects.toThrow(message);
    expect(findFirst).toHaveBeenCalledWith({
      where: { id: 'foreign', workspaceId: 'ws-1', telegramChannelId: 'channel-1' },
      select: expect.objectContaining({ id: true }),
    });
    expect(prisma.telegramAdSalePlacement.update).not.toHaveBeenCalled();
  });

  it('refuses a published post and a new format in one edit', async () => {
    const { service, prisma } = createService();
    prisma.telegramAdSalePlacement.findFirst.mockResolvedValue(makePlacement({ telegramAdProductId: 'format-24' }));
    prisma.telegramAdProduct.findFirst.mockResolvedValue({ id: 'format-48', name: '1/48' });
    (prisma as unknown as Record<string, { findFirst: jest.Mock }>).telegramPost.findFirst.mockResolvedValue({ id: 'post-b' });

    await expect(
      service.updatePlacement('user-1', 'sale-1', 'placement-1', { telegramPostId: 'post-b', telegramAdProductId: 'format-48' }),
    ).rejects.toThrow('Link the published post separately');
    expect(prisma.telegramAdSalePlacement.update).not.toHaveBeenCalled();
  });

  it('saves nothing when the publication started while the format was being changed', async () => {
    const { service, prisma } = createService();
    prisma.telegramAdSalePlacement.findFirst.mockResolvedValue(
      makePlacement({ status: TelegramAdPlacementStatus.SCHEDULED, managedPostId: 'managed-post-1' }),
    );
    prisma.telegramAdProduct.findFirst.mockResolvedValue({ id: 'format-48', name: '1/48' });
    prisma.$queryRaw.mockResolvedValue([makePlacement()]);
    prisma.$executeRaw.mockResolvedValue(0);

    await expect(
      service.updatePlacement('user-1', 'sale-1', 'placement-1', { telegramAdProductId: 'format-48' }),
    ).rejects.toThrow('before the ad is published');
    expect(prisma.telegramAdSalePlacement.update).not.toHaveBeenCalled();
  });

  it.each([
    ['48 hours', { deleteAfterHoursSnapshot: 48, isPermanentSnapshot: false }, '2026-08-05T10:00:00.000Z'],
    ['no auto-delete', { deleteAfterHoursSnapshot: null, isPermanentSnapshot: true }, null],
  ])('keeps the terms a deal was sold with when the same format is sent again: %s', async (_case, sold, deleteAt) => {
    const { service, prisma } = createService();
    const publishedAt = new Date('2026-08-03T10:00:00.000Z');
    const current = makePlacement({
      telegramAdProductId: 'format-48',
      topDurationMinutesSnapshot: 120,
      scheduledAt: publishedAt,
      publishedAt,
      ...sold,
    });
    prisma.telegramAdSalePlacement.findFirst.mockResolvedValue(current);
    // The channel's format was changed to 24 hours after the sale.
    prisma.telegramAdProduct.findFirst.mockResolvedValue({
      id: 'format-48', name: '1/48', topDurationMinutes: 60, feedDurationHours: 24,
      deleteAfterHours: 24, isPermanent: false,
    });
    prisma.telegramAdSalePlacement.update.mockResolvedValue(current);

    await service.updatePlacement('user-1', 'sale-1', 'placement-1', {
      telegramAdProductId: 'format-48',
      scheduledAt: '2026-08-03T11:00:00.000Z',
    });

    const [{ data }] = prisma.telegramAdSalePlacement.update.mock.calls[0] as [
      { data: { plannedDeleteAt: Date | null } },
    ];
    expect(Object.keys(data).filter((key) => key.endsWith('Snapshot'))).toEqual([]);
    expect(data.plannedDeleteAt?.toISOString() ?? null).toBe(deleteAt);
  });

  it.each([
    ['a changed duration alone', '1/48', { topDurationMinutes: 120 }, 60],
    ['a rename to 1/72', 'Weekend', { name: '1/72' }, 60],
    ['an old tab', '1/48', { name: '2/48', topDurationMinutes: 120 }, 60],
    ['a custom format', 'Weekend', { topDurationMinutes: 120 }, 120],
  ])('stores one hour for 1/48 and 1/72 only: %s', async (_case, name, patch, expected) => {
    const { service, prisma } = createService();
    const stamp = new Date('2026-08-01T00:00:00.000Z');
    const stored = { id: 'product-1', name, createdAt: stamp, updatedAt: stamp };
    prisma.telegramAdProduct.findFirst.mockResolvedValue(stored);
    prisma.telegramAdProduct.update.mockResolvedValue(stored);

    await service.updateProduct('user-1', 'product-1', patch);

    expect(prisma.telegramAdProduct.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ topDurationMinutes: expected }),
      }),
    );
  });

  it('projects exactly one notification for a fresh persisted MISSED transition', async () => {
    const { service, prisma, notificationProjector } = createService();
    const scheduled = makePlacement({
      status: TelegramAdPlacementStatus.SCHEDULED,
    });
    const missed = makePlacement({ status: TelegramAdPlacementStatus.MISSED });
    prisma.telegramAdSalePlacement.findFirst.mockResolvedValue(scheduled);
    prisma.telegramAdSalePlacement.updateMany.mockResolvedValue({ count: 1 });
    prisma.telegramAdSalePlacement.findUniqueOrThrow.mockResolvedValue(missed);
    prisma.telegramAdSale.findFirst.mockResolvedValue({
      advertiserId: 'contact-1',
    });

    await service.updatePlacement('user-1', 'sale-1', 'placement-1', {
      status: TelegramAdPlacementStatus.MISSED,
    });

    expect(notificationProjector.placementMissed).toHaveBeenCalledTimes(1);
    expect(notificationProjector.placementMissed).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({
        id: 'placement-1',
        advertiserId: 'contact-1',
      }),
    );
    expect(notificationProjector.publish).toHaveBeenCalledWith([
      'notification-1',
    ]);
  });

  it('does not project placement failure for an unchanged MISSED row', async () => {
    const { service, prisma, notificationProjector } = createService();
    const missed = makePlacement({ status: TelegramAdPlacementStatus.MISSED });
    prisma.telegramAdSalePlacement.findFirst.mockResolvedValue(missed);
    prisma.telegramAdSalePlacement.update.mockResolvedValue(missed);

    await service.updatePlacement('user-1', 'sale-1', 'placement-1', {
      status: TelegramAdPlacementStatus.MISSED,
    });

    expect(notificationProjector.placementMissed).not.toHaveBeenCalled();
    expect(notificationProjector.publish).toHaveBeenCalledWith([]);
  });

  it('creates advertising managed posts inside the channel Advertise system group', async () => {
    const {
      service,
      prisma,
      telegramChannelsService,
      telegramPostGroupsService,
    } = createService();
    jest.spyOn(service as any, 'getSaleDetails').mockResolvedValue(
      makeSale({
        assignedMemberId: 'member-1',
        placements: [makePlacement()],
      }),
    );
    telegramChannelsService.createManagedPost.mockResolvedValue({
      id: 'managed-post-1',
    });

    await service.createManagedPostFromPlacement(
      'user-1',
      'sale-1',
      'placement-1',
      { title: 'Advertising post' },
    );

    expect(
      telegramPostGroupsService.ensureAdvertiseSystemGroup,
    ).toHaveBeenCalledWith('ws-1', 'channel-1', 'member-1');
    expect(telegramChannelsService.createManagedPost).toHaveBeenCalledWith(
      'user-1',
      'channel-1',
      expect.objectContaining({
        title: 'Advertising post',
        deleteAfterHours: 24,
      }),
      expect.objectContaining({ groupId: 'advertise-group-1' }),
    );
    // The link and the end of "add later" are one write.
    const { onCreated } = telegramChannelsService.createManagedPost.mock.calls[0][3];
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    await onCreated({ telegramAdSalePlacement: { updateMany } }, 'managed-post-1');
    expect(updateMany.mock.calls[0][0].data).toMatchObject({
      managedPostId: 'managed-post-1',
      postPlan: null,
    });
  });

  it.each([
    ['ends "later" when a post is linked', { managedPostId: 'post-1' }, null, []],
    ['leaves the choice alone when it is not sent', { timezone: 'UTC' }, undefined, []],
    // Only a row that has no post takes it: see the race in telegram-ad-placement-post-plan.postgres.integration.spec.ts.
    ['writes the choice under the condition that there is no post', { postPlan: 'NONE' }, undefined, ['NONE']],
    ['takes the choice sent together with removing the post', { managedPostId: null, postPlan: 'LATER' }, undefined, ['LATER']],
  ] as const)('%s', async (_name, dto, inEdit, planned) => {
    const { service, prisma } = createService();
    prisma.telegramAdSalePlacement.findFirst.mockImplementation(async (args: any) => args.where?.AND ? null : makePlacement());
    prisma.telegramAdSalePlacement.update.mockResolvedValue(makePlacement());
    prisma.telegramAdSalePlacement.findUniqueOrThrow.mockResolvedValue(makePlacement());
    await service.updatePlacement('user-1', 'sale-1', 'placement-1', dto);
    expect(prisma.telegramAdSalePlacement.update.mock.calls[0][0].data.postPlan).toBe(inEdit);
    expect(prisma.telegramAdSalePlacement.updateMany.mock.calls.map(([call]) => call)).toEqual(planned.map((postPlan) => ({
      where: { id: 'placement-1', workspaceId: 'ws-1', managedPostId: null, telegramPostId: null }, data: { postPlan },
    })));
  });

  it('attaches a published managed post to a past placement and marks it published', async () => {
    const { service, prisma, telegramPostGroupsService } = createService();
    const placement = makePlacement({
      status: TelegramAdPlacementStatus.RESERVED,
      scheduledAt: new Date('2026-08-01T10:00:00.000Z'),
    });
    jest
      .spyOn(service as any, 'ensurePlacementBelongsToSale')
      .mockResolvedValue(placement);
    prisma.telegramManagedPost.findFirst.mockResolvedValue({
      id: 'managed-post-1',
      workspaceId: 'ws-1',
      telegramChannelId: 'channel-1',
      status: 'PUBLISHED',
      telegramIdVerificationStatus: 'VERIFIED',
      publishedAt: new Date('2026-08-01T18:00:00.000Z'),
      telegramMessageIds: ['42'],
      text: '**Offer**',
    });
    prisma.telegramPost.findFirst.mockResolvedValue({
      id: 'post-1',
      workspaceId: 'ws-1',
      telegramChannelId: 'channel-1',
      telegramMessageId: '42',
    });
    prisma.telegramAdSalePlacement.update.mockResolvedValue(
      makePlacement({
        status: TelegramAdPlacementStatus.PUBLISHED,
        managedPostId: 'managed-post-1',
        telegramPostId: 'post-1',
        publishedAt: new Date('2026-08-01T18:00:00.000Z'),
      }),
    );

    const wake = jest.fn();
    scheduledTaskWakeNotifier.on('changed', wake);
    try {
      await service.attachManagedPost('user-1', 'sale-1', 'placement-1', {
        managedPostId: 'managed-post-1',
      });
    } finally {
      scheduledTaskWakeNotifier.off('changed', wake);
    }

    expect(prisma.telegramAdSalePlacement.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'placement-1',
          status: { not: TelegramAdPlacementStatus.CANCELLED },
        },
        data: expect.objectContaining({
          managedPostId: 'managed-post-1',
          postPlan: null,
          creativeSnapshot: { preview: 'Offer', mediaKind: null },
          status: TelegramAdPlacementStatus.PUBLISHED,
          telegramPostId: 'post-1',
          publishedAt: new Date('2026-08-01T18:00:00.000Z'),
          plannedDeleteAt: new Date('2026-08-02T18:00:00.000Z'),
        }),
      }),
    );
    expect(wake).toHaveBeenCalledWith('telegram_ad_sales.due_deletions');
    expect(telegramPostGroupsService.addPostsToGroup).toHaveBeenCalledWith(
      'user-1',
      'advertise-group-1',
      { postIds: ['managed-post-1'] },
    );
  });

  it('rejects a Telegram post URL from another channel with a clear message', async () => {
    const { service, prisma } = createService();
    jest
      .spyOn(service as any, 'ensurePlacementBelongsToSale')
      .mockResolvedValue(makePlacement());
    prisma.telegramChannel.findFirst.mockResolvedValue({
      username: '@expected_channel',
      telegramChatId: '-1003988203250',
    });

    await expect(
      service.attachManagedPost('user-1', 'sale-1', 'placement-1', {
        telegramPostUrl: 'https://t.me/another_channel/42',
      }),
    ).rejects.toThrow('This post does not belong to this channel.');
  });

  it('creates immutable price snapshots', async () => {
    const { service, prisma } = createService();
    mockPricingPreview(service, {
      expectedViews: 1000,
      targetCpm: '10',
      recommendedPrice: '10',
      minimumPrice: '10',
      currency: 'USD',
    });
    prisma.telegramChannel.findFirst.mockResolvedValue({
      id: 'channel-1',
      workspaceId: 'ws-1',
      timePosts: [],
      language: 'UTC',
      adBaseCpm: decimal(10),
      adBaseCurrency: 'USD',
    });
    prisma.$queryRaw.mockResolvedValue(
      pricingSourceRows([
        {
          id: 'post-1',
          telegramChannelId: 'channel-1',
          postDate: new Date('2026-08-01T00:00:00.000Z'),
          viewsCount: 900,
          manualOwnViews: 0,
          excludeFromAnalytics: false,
          adSalePlacements: [],
          metricSnapshots: [],
        },
        {
          id: 'post-2',
          telegramChannelId: 'channel-1',
          postDate: new Date('2026-07-31T00:00:00.000Z'),
          viewsCount: 1000,
          manualOwnViews: 0,
          excludeFromAnalytics: false,
          adSalePlacements: [],
          metricSnapshots: [],
        },
        {
          id: 'post-3',
          telegramChannelId: 'channel-1',
          postDate: new Date('2026-07-30T00:00:00.000Z'),
          viewsCount: 1100,
          manualOwnViews: 0,
          excludeFromAnalytics: false,
          adSalePlacements: [],
          metricSnapshots: [],
        },
      ]),
    );
    prisma.telegramChannelAudienceSnapshot.findFirst.mockResolvedValue({
      avgViewsAdjusted: 1000,
      dataQuality: 'normal',
    });
    prisma.telegramAdPriceSnapshot.create
      .mockResolvedValueOnce({
        id: 'snapshot-1',
        expectedViews: 1000,
        targetCpm: decimal(10),
        recommendedPrice: decimal(10),
        minimumPrice: decimal(10),
        currency: 'USD',
        calculatedAt: new Date('2026-08-01T00:00:00.000Z'),
        createdAt: new Date('2026-08-01T00:00:00.000Z'),
      })
      .mockResolvedValueOnce({
        id: 'snapshot-2',
        expectedViews: 1000,
        targetCpm: decimal(10),
        recommendedPrice: decimal(10),
        minimumPrice: decimal(10),
        currency: 'USD',
        calculatedAt: new Date('2026-08-01T00:01:00.000Z'),
        createdAt: new Date('2026-08-01T00:01:00.000Z'),
      });

    const first = await service.createQuote('user-1', {
      telegramChannelId: 'channel-1',
      targetCpm: 10,
    });
    const second = await service.createQuote('user-1', {
      telegramChannelId: 'channel-1',
      targetCpm: 10,
    });

    expect(first.snapshotId).not.toBe(second.snapshotId);
    expect(prisma.telegramAdPriceSnapshot.create).toHaveBeenCalledTimes(2);
  });

  it('prices quote from post metrics available at scheduled time', async () => {
    const { service, prisma } = createService();
    const scheduledAt = new Date('2026-08-02T12:00:00.000Z');
    prisma.telegramChannel.findFirst.mockResolvedValue({
      id: 'channel-1',
      workspaceId: 'ws-1',
      timePosts: [],
      adBaseCpm: decimal(10),
      adBaseCurrency: 'UAH',
      currentSubscribersCount: 10000,
      ownViewsPerPost: null,
    });
    prisma.$queryRaw.mockResolvedValue(
      pricingSourceRows([
        {
          id: 'post-future',
          telegramChannelId: 'channel-1',
          postDate: new Date('2026-08-03T10:00:00.000Z'),
          viewsCount: 5000,
          manualOwnViews: null,
          excludeFromAnalytics: false,
          adSalePlacements: [],
          metricSnapshots: [
            {
              viewsCount: 5000,
              collectedAt: new Date('2026-08-03T12:00:00.000Z'),
            },
          ],
        },
        {
          id: 'post-1',
          telegramChannelId: 'channel-1',
          postDate: new Date('2026-08-01T10:00:00.000Z'),
          viewsCount: 9000,
          manualOwnViews: null,
          excludeFromAnalytics: false,
          adSalePlacements: [],
          metricSnapshots: [
            {
              viewsCount: 1000,
              collectedAt: new Date('2026-08-01T12:00:00.000Z'),
            },
            {
              viewsCount: 9000,
              collectedAt: new Date('2026-08-03T12:00:00.000Z'),
            },
          ],
        },
        {
          id: 'post-2',
          telegramChannelId: 'channel-1',
          postDate: new Date('2026-07-31T10:00:00.000Z'),
          viewsCount: 9100,
          manualOwnViews: null,
          excludeFromAnalytics: false,
          adSalePlacements: [],
          metricSnapshots: [
            {
              viewsCount: 1100,
              collectedAt: new Date('2026-07-31T12:00:00.000Z'),
            },
          ],
        },
        {
          id: 'post-3',
          telegramChannelId: 'channel-1',
          postDate: new Date('2026-07-30T10:00:00.000Z'),
          viewsCount: 9200,
          manualOwnViews: null,
          excludeFromAnalytics: false,
          adSalePlacements: [],
          metricSnapshots: [
            {
              viewsCount: 1200,
              collectedAt: new Date('2026-07-30T12:00:00.000Z'),
            },
          ],
        },
      ]),
    );
    prisma.telegramAdPriceSnapshot.create.mockImplementation(
      async ({ data }: any) => ({
        id: 'snapshot-historical',
        expectedViews: data.expectedViews,
        targetCpm: data.targetCpm,
        recommendedPrice: data.recommendedPrice,
        minimumPrice: data.minimumPrice,
        currency: data.currency,
        calculatedAt: new Date('2026-08-08T00:00:00.000Z'),
        createdAt: new Date('2026-08-08T00:00:00.000Z'),
      }),
    );

    const quote = await service.createQuote('user-1', {
      telegramChannelId: 'channel-1',
      targetCpm: 10,
      currency: 'UAH',
      scheduledAt: scheduledAt.toISOString(),
    });

    const pricingStatement = prisma.$queryRaw.mock.calls[0][0] as {
      sql: string;
      values: unknown[];
    };
    expect(pricingStatement.sql).toContain('post."postDate" <=');
    expect(pricingStatement.sql).toContain('snapshot."collectedAt" <=');
    expect(pricingStatement.values).toContainEqual(scheduledAt);
    expect(prisma.telegramPost.findMany).not.toHaveBeenCalled();
    expect(prisma.telegramAdPriceSnapshot.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          expectedViews: 1100,
          recommendedPrice: decimal(11),
          currency: 'UAH',
        }),
      }),
    );
    expect(quote.expectedViews).toBe(1100);
    expect(quote.recommendedPrice).toBe('11');
  });

  it('uses latest available pricing when a future quote has no scheduled-time sample yet', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-08-08T12:00:00.000Z'));
    const { service, prisma } = createService();
    prisma.telegramChannel.findFirst.mockResolvedValue({
      id: 'channel-1',
      workspaceId: 'ws-1',
      timePosts: [],
      adBaseCpm: decimal(10),
      adBaseCurrency: 'UAH',
      currentSubscribersCount: 10000,
      ownViewsPerPost: null,
    });
    prisma.$queryRaw
      .mockResolvedValueOnce(
        pricingSourceRows([
          {
            id: 'post-no-snapshot',
            telegramChannelId: 'channel-1',
            postDate: new Date('2026-08-05T10:00:00.000Z'),
            viewsCount: 7750,
            manualOwnViews: null,
            excludeFromAnalytics: false,
            adSalePlacements: [],
            metricSnapshots: [],
          },
        ]),
      )
      .mockResolvedValueOnce(
        pricingSourceRows([
          {
            id: 'post-1',
            telegramChannelId: 'channel-1',
            postDate: new Date('2026-08-05T10:00:00.000Z'),
            viewsCount: 7700,
            manualOwnViews: null,
            excludeFromAnalytics: false,
            adSalePlacements: [],
            metricSnapshots: [],
          },
          {
            id: 'post-2',
            telegramChannelId: 'channel-1',
            postDate: new Date('2026-08-04T10:00:00.000Z'),
            viewsCount: 7750,
            manualOwnViews: null,
            excludeFromAnalytics: false,
            adSalePlacements: [],
            metricSnapshots: [],
          },
          {
            id: 'post-3',
            telegramChannelId: 'channel-1',
            postDate: new Date('2026-08-03T10:00:00.000Z'),
            viewsCount: 7800,
            manualOwnViews: null,
            excludeFromAnalytics: false,
            adSalePlacements: [],
            metricSnapshots: [],
          },
        ]),
      );
    prisma.telegramAdPriceSnapshot.create.mockImplementation(
      async ({ data }: any) => ({
        id: 'snapshot-future-fallback',
        expectedViews: data.expectedViews,
        targetCpm: data.targetCpm,
        recommendedPrice: data.recommendedPrice,
        minimumPrice: data.minimumPrice,
        currency: data.currency,
        calculatedAt: new Date('2026-08-08T12:00:00.000Z'),
        createdAt: new Date('2026-08-08T12:00:00.000Z'),
      }),
    );

    const quote = await service.createQuote('user-1', {
      telegramChannelId: 'channel-1',
      targetCpm: 10,
      currency: 'UAH',
      scheduledAt: '2026-08-15T12:00:00.000Z',
    });

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    expect(prisma.telegramPost.findMany).not.toHaveBeenCalled();
    expect(quote.expectedViews).toBe(7750);
    expect(quote.recommendedPrice).toBe('77.5');
    jest.useRealTimers();
  });

  it('allows multiple reservations for the same channel and time', async () => {
    const { service, prisma } = createService();
    const placement = makePlacement({
      status: TelegramAdPlacementStatus.DRAFT,
    });
    const draftSale = makeSale({
      status: TelegramAdSaleStatus.DRAFT,
      placements: [placement],
    });
    const reservedSale = makeSale({
      status: TelegramAdSaleStatus.RESERVED,
      placements: [
        { ...placement, status: TelegramAdPlacementStatus.RESERVED },
      ],
    });
    prisma.telegramAdSale.findFirst.mockResolvedValue(draftSale);
    const findConflict = jest.fn().mockResolvedValue({
      id: 'conflict-1',
      telegramAdSaleId: 'sale-2',
      scheduledAt: new Date('2026-08-02T10:00:00.000Z'),
      status: TelegramAdPlacementStatus.RESERVED,
    });
    const updatePlacement = jest.fn();
    prisma.$transaction.mockImplementation(async (callback: any) =>
      callback({
        $executeRaw: jest.fn(),
        telegramAdSalePlacement: {
          findFirst: findConflict,
          update: updatePlacement,
        },
        telegramAdSale: {
          update: jest.fn(),
          findUniqueOrThrow: jest.fn().mockResolvedValue(reservedSale),
        },
      }),
    );

    await expect(service.reserveSale('user-1', 'sale-1', {})).resolves.toEqual(
      expect.objectContaining({ status: TelegramAdSaleStatus.RESERVED }),
    );
    expect(updatePlacement).toHaveBeenCalledWith({
      where: { id: placement.id },
      data: {
        scheduledAt: placement.scheduledAt,
        status: TelegramAdPlacementStatus.RESERVED,
      },
    });
    expect(findConflict).not.toHaveBeenCalled();
  });

  it('supports network placements with multiple channels', async () => {
    const { service, prisma } = createService();
    prisma.telegramAdSale.findFirst.mockResolvedValue(
      makeSale({
        placements: [],
      }),
    );
    prisma.telegramChannel.findFirst.mockResolvedValue({
      id: 'channel-1',
      workspaceId: 'ws-1',
      timePosts: [],
    });
    prisma.telegramChannelNetwork.findFirst.mockResolvedValue({
      id: 'network-1',
      workspaceId: 'ws-1',
      channels: [
        { telegramChannelId: 'channel-1' },
        { telegramChannelId: 'channel-2' },
      ],
    });
    prisma.telegramAdSalePlacement.create.mockResolvedValue(
      makePlacement({
        telegramChannelNetworkId: 'network-1',
      }),
    );

    const result = await service.addPlacement('user-1', 'sale-1', {
      telegramChannelId: 'channel-1',
      telegramChannelNetworkId: 'network-1',
      scheduledAt: '2026-08-02T10:00:00.000Z',
      timezone: 'UTC',
    });

    expect(result.telegramChannelNetworkId).toBe('network-1');
  });

  it.each([
    [undefined, 60],
    [120, 120],
    [180, 180],
  ])('adds a 1/48 placement asked for with %s minutes on top as %s', async (topDurationMinutes, stored) => {
    const { service, prisma } = createService();
    prisma.telegramAdSale.findFirst.mockResolvedValue(makeSale({ placements: [] }));
    prisma.telegramChannel.findFirst.mockResolvedValue({ id: 'channel-1', workspaceId: 'ws-1', timePosts: [] });
    prisma.telegramAdProduct.findFirst.mockResolvedValue({
      id: 'product-1',
      name: '1/48',
      topDurationMinutes: 60,
      feedDurationHours: 48,
      deleteAfterHours: 48,
      isPermanent: false,
      defaultFixedPrice: decimal(500),
    });
    prisma.telegramAdSalePlacement.create.mockResolvedValue(makePlacement());

    await service.addPlacement('user-1', 'sale-1', {
      telegramChannelId: 'channel-1',
      telegramAdProductId: 'product-1',
      topDurationMinutes,
      scheduledAt: '2026-08-02T10:00:00.000Z',
      timezone: 'UTC',
    });

    expect(prisma.telegramAdSalePlacement.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        telegramAdProductId: 'product-1',
        topDurationMinutesSnapshot: stored,
        feedDurationHoursSnapshot: 48,
        deleteAfterHoursSnapshot: 48,
        agreedPrice: decimal(500),
      }),
    });
  });

  it('gives a new placement the currency the deal has once a currency change in flight has committed', async () => {
    const { service, prisma } = createService();
    // Read before the change committed, then again under the deal's currency lock.
    prisma.telegramAdSale.findFirst
      .mockResolvedValueOnce(makeSale({ placements: [], settlementCurrency: 'UAH' }))
      .mockResolvedValueOnce({ settlementCurrency: 'USD' });
    prisma.telegramChannel.findFirst.mockResolvedValue({ id: 'channel-1', workspaceId: 'ws-1', timePosts: [] });
    prisma.telegramAdSalePlacement.create.mockResolvedValue(makePlacement());

    await service.addPlacement('user-1', 'sale-1', {
      telegramChannelId: 'channel-1',
      scheduledAt: '2026-08-02T10:00:00.000Z',
      timezone: 'UTC',
    });

    expect(prisma.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      prisma.telegramAdSalePlacement.create.mock.invocationCallOrder[0],
    );
    expect(prisma.telegramAdSalePlacement.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ currency: 'USD' }) }),
    );

    // A currency the client, snapshot or product still carries from before the change is refused.
    prisma.telegramAdSale.findFirst
      .mockResolvedValueOnce(makeSale({ placements: [], settlementCurrency: 'UAH' }))
      .mockResolvedValueOnce({ settlementCurrency: 'USD' });
    await expect(
      service.addPlacement('user-1', 'sale-1', {
        telegramChannelId: 'channel-1',
        scheduledAt: '2026-08-03T10:00:00.000Z',
        timezone: 'UTC',
        currency: 'UAH',
      }),
    ).rejects.toThrow('Placement currency (UAH) must match the deal currency (USD)');
    expect(prisma.telegramAdSalePlacement.create).toHaveBeenCalledTimes(1);
  });

  it('creates payment transactions with allocations', async () => {
    const { service, prisma, financeCategoriesService } = createService();
    prisma.telegramAdSale.findFirst.mockResolvedValue(
      makeSale({
        status: TelegramAdSaleStatus.CONFIRMED,
        placements: [
          makePlacement({
            agreedPrice: decimal(200),
            paymentAllocations: [],
          }),
        ],
      }),
    );
    prisma.account.findFirst.mockResolvedValue({
      id: 'account-1',
      workspaceId: 'ws-1',
      name: 'Main account',
      currency: 'USD',
      isActive: true,
    });
    prisma.workspace.findUnique.mockResolvedValue({ primaryCurrency: 'USD' });
    prisma.transactionCategory.findFirst.mockResolvedValue({
      id: 'category-1',
      name: 'Channel Advertising Revenue',
    });
    prisma.telegramAdSalePayment.findFirst.mockResolvedValue(null);
    prisma.$transaction.mockImplementation(async (callback: any) =>
      callback({
        $queryRaw: jest.fn().mockResolvedValue([{ currency: 'USD' }]),
        account: {
          findFirst: jest.fn().mockResolvedValue({ id: 'account-1' }),
        },
        telegramAdSale: {
          count: jest.fn().mockResolvedValue(0),
          findFirst: jest.fn().mockResolvedValue({
            status: TelegramAdSaleStatus.CONFIRMED,
            financeSkipped: false,
            settlementCurrency: 'USD',
          }),
        },
        telegramAdSalePlacement: {
          findMany: jest.fn().mockResolvedValue([
            makePlacement({
              agreedPrice: decimal(200),
              paymentAllocations: [],
            }),
          ]),
        },
        transaction: {
          create: jest.fn().mockResolvedValue({
            id: 'tx-1',
          }),
        },
        telegramAdSalePayment: {
          create: jest.fn().mockResolvedValue(
            makePayment({
              amount: decimal(120),
              allocations: [
                {
                  id: 'allocation-1',
                  workspaceId: 'ws-1',
                  telegramAdSalePaymentId: 'payment-1',
                  telegramAdSalePlacementId: 'placement-1',
                  amount: decimal(120),
                  currency: 'USD',
                  amountInPrimaryCurrency: decimal(120),
                  createdAt: new Date('2026-08-01T09:00:00.000Z'),
                },
              ],
            }),
          ),
        },
      }),
    );

    const payment = await service.createPayment('user-1', 'sale-1', {
      accountId: 'account-1',
      amount: 120,
      currency: 'USD',
      paidAt: '2026-08-01T09:00:00.000Z',
      notes: 'First tranche',
      allocations: [{ placementId: 'placement-1', amount: 120 }],
      idempotencyKey: 'idem-1',
    });

    expect(
      financeCategoriesService.ensureSystemCategories,
    ).toHaveBeenCalledWith('ws-1');
    expect(payment.amount).toBe('120');
    expect(payment.allocations).toHaveLength(1);
    expect(payment.allocations[0].amount).toBe('120');
  });

  it('rejects payment allocations that exceed payment amount', async () => {
    const { service, prisma } = createService();
    prisma.telegramAdSale.findFirst.mockResolvedValue(
      makeSale({
        placements: [
          makePlacement({ agreedPrice: decimal(300), paymentAllocations: [] }),
        ],
      }),
    );
    prisma.account.findFirst.mockResolvedValue({
      id: 'account-1',
      workspaceId: 'ws-1',
      name: 'Main account',
      currency: 'USD',
      isActive: true,
    });
    prisma.workspace.findUnique.mockResolvedValue({ primaryCurrency: 'USD' });
    prisma.transactionCategory.findFirst.mockResolvedValue({
      id: 'category-1',
      name: 'Channel Advertising Revenue',
    });

    await expect(
      service.createPayment('user-1', 'sale-1', {
        accountId: 'account-1',
        amount: 100,
        currency: 'USD',
        paidAt: '2026-08-01T09:00:00.000Z',
        allocations: [{ placementId: 'placement-1', amount: 120 }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('reuses idempotent payments instead of creating duplicates', async () => {
    const { service, prisma } = createService();
    prisma.telegramAdSale.findFirst.mockResolvedValue(
      makeSale({
        placements: [
          makePlacement({ agreedPrice: decimal(200), paymentAllocations: [] }),
        ],
      }),
    );
    prisma.account.findFirst.mockResolvedValue({
      id: 'account-1',
      workspaceId: 'ws-1',
      name: 'Main account',
      currency: 'USD',
      isActive: true,
    });
    prisma.workspace.findUnique.mockResolvedValue({ primaryCurrency: 'USD' });
    prisma.transactionCategory.findFirst.mockResolvedValue({
      id: 'category-1',
      name: 'Channel Advertising Revenue',
    });
    prisma.telegramAdSalePayment.findFirst.mockResolvedValue(makePayment());

    const existing = await service.createPayment('user-1', 'sale-1', {
      accountId: 'account-1',
      amount: 120,
      currency: 'USD',
      paidAt: '2026-08-01T09:00:00.000Z',
      allocations: [{ placementId: 'placement-1', amount: 120 }],
      idempotencyKey: 'idem-1',
      notes: 'First tranche',
    });

    expect(existing.id).toBe('payment-1');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('updates payment and its finance transaction together', async () => {
    const { service, prisma } = createService();
    prisma.telegramAdSale.findFirst.mockResolvedValue(
      makeSale({
        assignedMemberId: 'member-1',
        settlementCurrency: 'UAH',
        placements: [
          makePlacement({
            agreedPrice: decimal(200),
            currency: 'UAH',
            paymentAllocations: [
              {
                id: 'allocation-1',
                telegramAdSalePaymentId: 'payment-1',
                amount: decimal(120),
                payment: { status: TelegramAdSalePaymentStatus.ACTIVE },
              },
            ],
          }),
        ],
      }),
    );
    prisma.telegramAdSalePayment.findFirst.mockResolvedValue(makePayment());
    prisma.account.findFirst.mockResolvedValue({
      id: 'account-2',
      workspaceId: 'ws-1',
      name: 'UAH account',
      currency: 'UAH',
      isActive: true,
    });
    prisma.workspace.findUnique.mockResolvedValue({ primaryCurrency: 'UAH' });
    const transactionUpdate = jest.fn();
    const allocationDeleteMany = jest.fn();
    const paymentUpdate = jest.fn().mockResolvedValue(
      makePayment({
        accountId: 'account-2',
        amount: decimal(150),
        currency: 'UAH',
        paidAt: new Date('2026-08-03T10:00:00.000Z'),
        allocations: [
          {
            id: 'allocation-2',
            workspaceId: 'ws-1',
            telegramAdSalePaymentId: 'payment-1',
            telegramAdSalePlacementId: 'placement-1',
            amount: decimal(150),
            currency: 'UAH',
            amountInPrimaryCurrency: decimal(150),
            createdAt: new Date('2026-08-03T10:00:00.000Z'),
          },
        ],
      }),
    );
    prisma.$transaction.mockImplementation(async (callback: any) =>
      callback({
        account: {
          findFirst: jest.fn().mockResolvedValue({ id: 'account-2' }),
        },
        telegramAdSale: {
          findFirst: jest.fn().mockResolvedValue({
            settlementCurrency: 'UAH',
            financeSkipped: false,
          }),
        },
        telegramAdSalePlacement: {
          findMany: jest.fn().mockResolvedValue([
            makePlacement({
              agreedPrice: decimal(200),
              currency: 'UAH',
              paymentAllocations: [],
            }),
          ]),
        },
        transaction: { update: transactionUpdate },
        telegramAdSalePaymentAllocation: { deleteMany: allocationDeleteMany },
        telegramAdSalePayment: { update: paymentUpdate },
      }),
    );

    const updated = await service.updatePayment(
      'user-1',
      'sale-1',
      'payment-1',
      {
        accountId: 'account-2',
        amount: 150,
        currency: 'UAH',
        paidAt: '2026-08-03T10:00:00.000Z',
        notes: 'Updated payment',
        allocations: [{ placementId: 'placement-1', amount: 150 }],
      },
    );

    expect(transactionUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'tx-1', workspaceId: 'ws-1', deletedAt: null },
        data: expect.objectContaining({
          accountId: 'account-2',
          amount: decimal(150),
          currency: 'UAH',
          date: new Date('2026-08-03T10:00:00.000Z'),
          description: 'Updated payment',
        }),
      }),
    );
    expect(allocationDeleteMany).toHaveBeenCalledWith({
      where: { telegramAdSalePaymentId: 'payment-1', workspaceId: 'ws-1' },
    });
    expect(paymentUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          accountId: 'account-2',
          amount: decimal(150),
          currency: 'UAH',
          allocations: {
            create: [
              expect.objectContaining({
                telegramAdSalePlacementId: 'placement-1',
                amount: decimal(150),
                currency: 'UAH',
              }),
            ],
          },
        }),
      }),
    );
    expect(updated.amount).toBe('150');
  });

  it('preserves the historical payment valuation and allocations for notes-only edits', async () => {
    const { service, prisma } = createFinancialReviewService();
    const payment = makePayment({
      exchangeRateToPrimary: decimal(0.27),
      amountInPrimaryCurrency: decimal(32.4),
    });
    prisma.telegramAdSale.findFirst.mockResolvedValue(makeSale());
    prisma.telegramAdSalePayment.findFirst.mockResolvedValue(payment);
    const noteUpdate = jest
      .fn()
      .mockResolvedValue({ ...payment, notes: 'Only a note' });
    const transactionUpdate = jest
      .fn()
      .mockResolvedValue({ id: 'tx-1', description: 'Only a note' });
    const allocationDelete = jest.fn();
    prisma.$transaction.mockImplementation(
      (callback: (tx: unknown) => unknown) =>
        callback({
          telegramAdSalePayment: { update: noteUpdate },
          transaction: { update: transactionUpdate },
          telegramAdSalePaymentAllocation: { deleteMany: allocationDelete },
        }),
    );

    const result = await service.updatePayment(
      'user-1',
      'sale-1',
      'payment-1',
      { notes: 'Only a note' },
    );
    expect(result.exchangeRateToPrimary).toBe('0.27');
    expect(result.amountInPrimaryCurrency).toBe('32.4');
    expect(result.allocations).toHaveLength(1);
    expect(prisma.account.findFirst).not.toHaveBeenCalled();
    expect(noteUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { notes: 'Only a note', updatedAt: expect.any(Date) as Date },
      }),
    );
    expect(transactionUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: { description: 'Only a note' } }),
    );
    expect(allocationDelete).not.toHaveBeenCalled();
  });

  it('rejects a payment denominated in a different currency from its receiving account', async () => {
    const { service, prisma } = createFinancialReviewService();
    prisma.telegramAdSale.findFirst.mockResolvedValue(
      makeSale({ settlementCurrency: 'PLN' }),
    );
    prisma.account.findFirst.mockResolvedValue({
      id: 'account-1',
      workspaceId: 'ws-1',
      currency: 'USD',
    });
    await expect(
      service.createPayment('user-1', 'sale-1', {
        accountId: 'account-1',
        amount: 100,
        currency: 'PLN',
        paidAt: '2026-08-01T09:00:00.000Z',
        allocations: [],
      }),
    ).rejects.toThrow('Payment currency must match');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects payment currency differing from the settlement or allocated placement currency', async () => {
    const { service, prisma } = createFinancialReviewService();
    prisma.telegramAdSale.findFirst.mockResolvedValue(
      makeSale({ settlementCurrency: 'EUR' }),
    );
    const payment = {
      accountId: 'account-1',
      amount: 20,
      currency: 'USD',
      paidAt: '2026-08-01T09:00:00.000Z',
      allocations: [{ placementId: 'placement-1', amount: 20 }],
    };
    await expect(
      service.createPayment('user-1', 'sale-1', payment),
    ).rejects.toThrow('deal settlement currency');
    prisma.telegramAdSale.findFirst.mockResolvedValue(
      makeSale({
        settlementCurrency: 'USD',
        placements: [makePlacement({ currency: 'PLN' })],
      }),
    );
    prisma.account.findFirst.mockResolvedValue({
      id: 'account-1',
      workspaceId: 'ws-1',
      currency: 'USD',
    });
    prisma.workspace.findUnique.mockResolvedValue({ primaryCurrency: 'USD' });
    prisma.transactionCategory.findFirst.mockResolvedValue({
      id: 'category-1',
      name: 'Channel Advertising Revenue',
    });
    await expect(
      service.createPayment('user-1', 'sale-1', payment),
    ).rejects.toThrow('placement settlement currency');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('voids a payment by creating a reversal transaction', async () => {
    const { service, prisma } = createService();
    prisma.telegramAdSalePayment.findFirst.mockResolvedValue(
      makePayment({
        account: {
          id: 'account-1',
          workspaceId: 'ws-1',
          name: 'Main account',
          currency: 'USD',
        },
      }),
    );
    prisma.transactionCategory.findFirst.mockResolvedValue({
      id: 'category-2',
      name: 'Telegram ad sales reversal',
    });
    prisma.$transaction.mockImplementation(async (callback: any) =>
      callback({
        transaction: {
          create: jest.fn().mockResolvedValue({
            id: 'reversal-tx-1',
          }),
        },
        telegramAdSalePayment: {
          update: jest.fn().mockResolvedValue(
            makePayment({
              status: TelegramAdSalePaymentStatus.VOIDED,
              voidReason: 'Refunded',
              voidedAt: new Date('2026-08-01T10:00:00.000Z'),
              reversalTransactionId: 'reversal-tx-1',
              reversalTransaction: {
                id: 'reversal-tx-1',
                date: new Date('2026-08-01T10:00:00.000Z'),
                amount: decimal(120),
                type: TransactionType.expense,
                category: 'Telegram ad sales reversal',
              },
            }),
          ),
        },
      }),
    );

    const voided = await service.voidPayment('user-1', 'sale-1', 'payment-1', {
      reason: 'Refunded',
    });

    expect(voided.status).toBe(TelegramAdSalePaymentStatus.VOIDED);
    expect(voided.reversalTransactionId).toBe('reversal-tx-1');
  });

  it('reconciles sale metrics and stores actual cpm from telegram snapshots', async () => {
    const { service, prisma } = createService();
    prisma.telegramAdSale.findFirst.mockResolvedValue(
      makeSale({
        placements: [
          makePlacement({
            status: TelegramAdPlacementStatus.PUBLISHED,
            publishedAt: new Date('2026-08-01T09:00:00.000Z'),
            agreedPrice: decimal(100),
            managedPostId: 'managed-post-1',
            telegramPostId: 'post-1',
          }),
        ],
      }),
    );
    prisma.telegramAdSalePlacement.findFirst.mockResolvedValue(
      makePlacement({
        status: TelegramAdPlacementStatus.PUBLISHED,
        publishedAt: new Date('2026-08-01T09:00:00.000Z'),
        agreedPrice: decimal(100),
        managedPostId: 'managed-post-1',
        telegramPostId: 'post-1',
        telegramPost: {
          workspaceId: 'ws-1',
          telegramChannelId: 'channel-1',
          id: 'post-1',
          postDate: new Date('2026-08-01T09:00:00.000Z'),
          viewsCount: 500,
        },
      }),
    );
    prisma.telegramPostMetricSnapshot.findMany.mockResolvedValue([
      {
        id: 'metric-1',
        collectedAt: new Date('2026-08-02T08:00:00.000Z'),
        viewsCount: 480,
      },
      {
        id: 'metric-2',
        collectedAt: new Date('2026-08-03T08:00:00.000Z'),
        viewsCount: 500,
      },
    ]);
    prisma.telegramAdSalePlacement.update.mockResolvedValue(undefined);

    const metrics = await service.saleMetrics('user-1', 'sale-1');

    expect(metrics.placements[0]).toMatchObject({
      placementId: 'placement-1',
      actualViewsFinal: 500,
      actualCpm: '200',
    });
    expect(prisma.telegramAdSalePlacement.update).toHaveBeenCalled();
  });

  it.each(['UNVERIFIED', 'MISMATCH', 'MISSING'])(
    'does not read metrics through an existing Telegram post for a %s managed identity',
    async (telegramIdVerificationStatus) => {
      const { service, prisma } = createService();
      prisma.telegramAdSale.findFirst.mockResolvedValue(
        makeSale({
          placements: [
            makePlacement({
              managedPostId: 'managed-post-1',
              telegramPostId: 'post-1',
            }),
          ],
        }),
      );
      prisma.telegramAdSalePlacement.findFirst.mockResolvedValue(
        makePlacement({
          managedPostId: 'managed-post-1',
          telegramPostId: 'post-1',
          managedPost: {
            id: 'managed-post-1',
            status: TelegramManagedPostStatus.PUBLISHED,
            telegramIdVerificationStatus,
            telegramMessageIds: ['42'],
          },
          telegramPost: {
            id: 'post-1',
            postDate: new Date('2026-08-01T09:00:00.000Z'),
            viewsCount: 999,
          },
        }),
      );

      const metrics = await service.saleMetrics('user-1', 'sale-1');

      expect(metrics.placements[0]).toMatchObject({
        actualViews24h: null,
        actualViews48h: null,
        actualViewsFinal: null,
        actualCpm: null,
      });
      expect(prisma.telegramPostMetricSnapshot.findMany).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['UNVERIFIED', 'post-1'],
    ['MISMATCH', 'post-1'],
    ['MISSING', 'post-1'],
    ['UNVERIFIED', null],
    ['MISMATCH', null],
    ['MISSING', null],
  ])(
    'does not bind a %s managed identity during sale sync (existing Telegram post: %s)',
    async (telegramIdVerificationStatus, telegramPostId) => {
      const { service, prisma, telegramChannelsService } = createService();
      const placement = makePlacement({
        managedPostId: 'managed-post-1',
        telegramPostId,
      });
      jest
        .spyOn(service as any, 'getSaleDetails')
        .mockResolvedValue(makeSale({ placements: [placement] }));
      jest
        .spyOn(service as any, 'reconcilePlacementMetrics')
        .mockResolvedValue({
          actualViews24h: null,
          actualViews48h: null,
          actualViewsFinal: null,
          actualCpm: null,
        });
      prisma.telegramManagedPost.findFirst.mockResolvedValue({
        id: 'managed-post-1',
        status: TelegramManagedPostStatus.PUBLISHED,
        publishedAt: new Date('2026-08-01T09:00:00.000Z'),
        telegramIdVerificationStatus,
        telegramMessageIds: ['42'],
      });
      prisma.telegramAdSalePlacement.updateMany.mockResolvedValue({ count: 1 });

      await service.reconcileSale('user-1', 'sale-1');

      expect(telegramChannelsService.syncManagedPosts).toHaveBeenCalledWith(
        'user-1',
        'channel-1',
      );
      expect(prisma.telegramPost.findFirst).not.toHaveBeenCalled();
      const data = prisma.telegramAdSalePlacement.updateMany.mock.calls[0][0].data;
      expect(data.status).toBeUndefined();
      expect(data.telegramPostId).toBe(telegramPostId ? null : undefined);
    },
  );

  it('builds workspace analytics summary from aggregated placements and alerts', async () => {
    const { service, prisma } = createService();
    prisma.telegramAdSalePlacement.aggregate.mockResolvedValue({
      _sum: { agreedPrice: decimal(75) },
    });

    const datasetSpy = jest
      .spyOn(service as any, 'adAnalyticsDataset')
      .mockResolvedValue({
        placements: [
          {
            ...makePlacement({
              telegramChannelId: 'channel-1',
              agreedPrice: decimal(150),
              minimumPrice: decimal(120),
              recommendedPrice: decimal(160),
              expectedViews: 1000,
              actualViewsFinal: 900,
              paymentAllocations: [
                {
                  amount: decimal(100),
                  amountInPrimaryCurrency: decimal(100),
                  payment: { status: TelegramAdSalePaymentStatus.ACTIVE },
                },
              ],
              recognizedAllocations: [
                {
                  amount: decimal(100),
                  amountInPrimaryCurrency: decimal(100),
                  payment: { status: TelegramAdSalePaymentStatus.ACTIVE },
                },
              ],
              sale: {
                id: 'sale-1',
                advertiserName: 'Advertiser',
                status: TelegramAdSaleStatus.CONFIRMED,
                createdAt: new Date('2026-07-01T00:00:00.000Z'),
                settlementCurrency: 'USD',
              },
            }),
          },
        ],
        channels: [{ id: 'channel-1', title: 'Channel One', username: 'one' }],
      } as any);
    jest.spyOn(service as any, 'inventorySlotsForChannels').mockResolvedValue([
      { channelId: 'channel-1', state: 'AVAILABLE', existingPlacement: null },
      {
        channelId: 'channel-1',
        state: 'SOLD',
        existingPlacement: { status: TelegramAdPlacementStatus.PUBLISHED },
      },
      { channelId: 'channel-1', state: 'PAST', existingPlacement: null },
    ]);
    const controller = new TelegramAdSalesAnalyticsController(service);
    const result = await controller.analyticsSummary({ sub: 'user-1' } as never, {
      dateFrom: '2026-08-01',
      dateTo: '2026-08-31',
      networkId: 'network-1',
    });

    expect(result.paidRevenue).toBe('100');
    expect(result.currency).toBe('USD');
    // One payment settles a placement deal, even a smaller one (#9846).
    expect(result.accountsReceivable).toBe('0');
    expect(result.revenuePreviousMonth).toBe('75');
    expect(JSON.parse(JSON.stringify(result))).toMatchObject({
      paidRevenue: '100',
      accountsReceivable: '0',
      revenuePreviousMonth: '75',
      currency: 'USD',
    });
    expect(result.monthOverMonthChangePercent).toBe(100);
    expect(result.bestChannelByRevenue?.channelId).toBe('channel-1');
    expect(result.paymentOverdueCount).toBe(0);
    expect(datasetSpy).toHaveBeenCalledWith(
      expect.objectContaining({ networkId: 'network-1' }),
    );
    expect(datasetSpy).toHaveBeenCalledTimes(1);
    expect(prisma.telegramAdSalePlacement.aggregate).toHaveBeenCalledTimes(1);
  });

  it('scopes analytics summary to selected channel ids', async () => {
    const { service } = createService();
    const datasetSpy = jest
      .spyOn(service as any, 'adAnalyticsDataset')
      .mockResolvedValue({
        placements: [],
        channels: [],
      } as any);
    jest
      .spyOn(service as any, 'inventorySlotsForChannels')
      .mockResolvedValue([]);

    await service.analyticsSummary('user-1', {
      rangeDays: 30,
      channelIds: ['channel-1', 'channel-2'],
    });

    expect(datasetSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        channelIds: ['channel-1', 'channel-2'],
      }),
    );
  });

  it('keeps one networkless current source for network-filtered channel cards', async () => {
    const { service, prisma, workspaceService } = createService();
    const datasetSpy = jest
      .spyOn(service as any, 'adAnalyticsDataset')
      .mockResolvedValue({ placements: [], channels: [] });
    jest
      .spyOn(service as any, 'inventorySlotsForChannels')
      .mockResolvedValue([]);
    jest.spyOn(service as any, 'loadInventorySnapshots').mockResolvedValue([]);
    jest
      .spyOn((service as any).pricingReader, 'latestSnapshotsForChannels')
      .mockResolvedValue(new Map());
    prisma.telegramChannel.findMany.mockResolvedValue([
      { id: 'channel-1', title: 'One', photoUrl: null },
      { id: 'channel-2', title: 'Two', photoUrl: null },
    ]);

    const result = await service.analyticsOverview('user-1', {
      channelIds: ['channel-1', 'channel-2'],
      networkId: 'network-1',
    });

    expect(result.channels.map((channel) => channel.channelId)).toEqual([
      'channel-1',
      'channel-2',
    ]);
    expect(datasetSpy).toHaveBeenCalledTimes(2);
    expect(datasetSpy).toHaveBeenCalledWith(
      expect.objectContaining({ channelIds: ['channel-1', 'channel-2'] }),
    );
    expect(prisma.telegramAdSalePlacement.aggregate).toHaveBeenCalledTimes(1);
    expect(workspaceService.resolveWorkspaceIdForUser).toHaveBeenCalledTimes(1);
  });

  it('rejects analytics over the selected-channel limit instead of truncating', async () => {
    const { service, workspaceService } = createService();

    await expect(
      service.analyticsOverview('user-1', {
        channelIds: Array.from({ length: 7 }, (_, index) => `channel-${index}`),
      }),
    ).rejects.toThrow('Analytics supports at most 6 selected channels');

    expect(workspaceService.resolveWorkspaceIdForUser).not.toHaveBeenCalled();
  });

  it('expands the analytics overview to the full sale history when requested', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-08-26T12:00:00.000Z'));
    const { service, prisma } = createService();
    prisma.workspace.findUnique.mockResolvedValue({ id: 'ws-1' });
    prisma.telegramAdSale.findFirst.mockResolvedValue({
      createdAt: new Date('2024-01-10T09:00:00.000Z'),
    });
    prisma.telegramAdSalePlacement.findFirst.mockResolvedValue({
      scheduledAt: new Date('2023-12-20T18:00:00.000Z'),
    });
    const datasetSpy = jest
      .spyOn(service as any, 'adAnalyticsDataset')
      .mockResolvedValue({ placements: [], channels: [] });
    jest
      .spyOn(service as any, 'inventorySlotsForChannels')
      .mockResolvedValue([]);
    jest.spyOn(service as any, 'loadInventorySnapshots').mockResolvedValue([]);
    jest
      .spyOn(service as any, 'resolveAnalyticsChannelIds')
      .mockResolvedValue([]);

    await service.analyticsOverview('user-1', { allTime: true });

    expect(datasetSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        from: new Date('2023-12-20T00:00:00.000Z'),
        to: new Date('2026-08-26T12:00:00.000Z'),
      }),
    );
    expect(prisma.telegramAdSale.findFirst).toHaveBeenCalledWith({
      where: { workspaceId: 'ws-1' },
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true },
    });
    jest.useRealTimers();
  });

  it('builds channel analytics with revenue, fill rate, and recent sales', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-08-08T12:00:00.000Z'));
    const { service, prisma } = createService();
    prisma.telegramChannel.findFirst.mockResolvedValueOnce({
      id: 'channel-1',
      workspaceId: 'ws-1',
      title: 'Channel One',
      username: 'one',
      timePosts: [],
    });
    prisma.telegramAdPriceSnapshot.findMany.mockResolvedValue([
      {
        id: 'snapshot-1',
        expectedViews: 1800,
        recommendedPrice: decimal(180),
        minimumPrice: decimal(140),
      },
    ]);
    jest.spyOn(service as any, 'adAnalyticsDataset').mockResolvedValue({
      placements: [
        {
          ...makePlacement({
            status: TelegramAdPlacementStatus.PUBLISHED,
            telegramChannelId: 'channel-1',
            agreedPrice: decimal(150),
            recommendedPrice: decimal(180),
            minimumPrice: decimal(140),
            expectedViews: 1000,
            actualViews24h: 700,
            actualViews48h: 850,
            actualViewsFinal: 900,
            paymentAllocations: [
              {
                amount: decimal(120),
                amountInPrimaryCurrency: decimal(120),
                payment: { status: TelegramAdSalePaymentStatus.ACTIVE },
              },
            ],
            recognizedAllocations: [
              {
                amount: decimal(120),
                amountInPrimaryCurrency: decimal(120),
                payment: { status: TelegramAdSalePaymentStatus.ACTIVE },
              },
            ],
            sale: {
              id: 'sale-1',
              advertiserName: 'Advertiser',
              status: TelegramAdSaleStatus.CONFIRMED,
              createdAt: new Date('2026-07-20T00:00:00.000Z'),
              settlementCurrency: 'USD',
            },
          }),
        },
      ],
      payments: [],
      channels: [{ id: 'channel-1', title: 'Channel One', username: 'one' }],
    } as any);
    jest.spyOn(service as any, 'inventorySlotsForChannels').mockResolvedValue([
      {
        channelId: 'channel-1',
        state: 'PAST',
        scheduledAt: new Date('2026-08-01T10:00:00.000Z'),
        minimumPrice: '0',
        existingPlacement: null,
      },
      {
        channelId: 'channel-1',
        state: 'SOLD',
        scheduledAt: new Date('2026-08-02T10:00:00.000Z'),
        minimumPrice: '140',
        existingPlacement: { status: TelegramAdPlacementStatus.PUBLISHED },
      },
    ]);

    const result = await service.channelAnalytics('user-1', 'channel-1', {
      dateFrom: '2026-08-01',
      dateTo: '2026-08-31',
    });

    expect(result.revenue.totalAgreedRevenue).toBe('150');
    expect(result.revenue.currency).toBe('USD');
    expect(result.revenue.totalPaidRevenue).toBe('120');
    expect(result.revenue.elapsedMinimumRevenue).toBe('140');
    expect(result.revenue.elapsedSoldRevenue).toBe('150');
    expect(result.revenue.elapsedRevenueGap).toBe('0');
    expect(result.placements.slotsEligible).toBe(2);
    expect(result.placements.slotFillRate).toBe(50);
    expect(result.performance.actualViewsFinal).toBe(900);
    expect(result.recentSales[0]?.advertiserName).toBe('Advertiser');
    expect(JSON.parse(JSON.stringify(result.revenue))).toMatchObject({
      totalAgreedRevenue: '150',
      totalPaidRevenue: '120',
      currency: 'USD',
    });
  });

  it('calculates elapsed plan versus sold revenue only for past selected-period placements', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-08-08T12:00:00.000Z'));
    const { service, prisma } = createService();
    prisma.telegramChannel.findFirst.mockResolvedValueOnce({
      id: 'channel-1',
      workspaceId: 'ws-1',
      title: 'Channel One',
      username: 'one',
      timePosts: [],
    });
    prisma.telegramAdPriceSnapshot.findMany.mockResolvedValue([]);
    jest.spyOn(service as any, 'adAnalyticsDataset').mockResolvedValue({
      placements: [
        makePlacement({
          id: 'placement-past-1',
          status: TelegramAdPlacementStatus.PUBLISHED,
          telegramChannelId: 'channel-1',
          scheduledAt: new Date('2026-08-06T10:00:00.000Z'),
          minimumPrice: decimal(100),
          agreedPrice: decimal(60),
          sale: makeSale({
            id: 'sale-past-1',
            status: TelegramAdSaleStatus.CONFIRMED,
            settlementCurrency: 'USD',
          }),
        }),
        makePlacement({
          id: 'placement-past-2',
          status: TelegramAdPlacementStatus.COMPLETED,
          telegramChannelId: 'channel-1',
          scheduledAt: new Date('2026-08-07T10:00:00.000Z'),
          minimumPrice: decimal(75),
          agreedPrice: decimal(60),
          sale: makeSale({
            id: 'sale-past-2',
            status: TelegramAdSaleStatus.CONFIRMED,
            settlementCurrency: 'USD',
          }),
        }),
        makePlacement({
          id: 'placement-future',
          status: TelegramAdPlacementStatus.SCHEDULED,
          telegramChannelId: 'channel-1',
          scheduledAt: new Date('2026-08-09T10:00:00.000Z'),
          minimumPrice: decimal(70),
          agreedPrice: decimal(60),
          sale: makeSale({
            id: 'sale-future',
            status: TelegramAdSaleStatus.CONFIRMED,
            settlementCurrency: 'USD',
          }),
        }),
      ],
      payments: [],
      channels: [{ id: 'channel-1', title: 'Channel One', username: 'one' }],
    } as any);
    jest.spyOn(service as any, 'inventorySlotsForChannels').mockResolvedValue([
      {
        channelId: 'channel-1',
        state: 'SOLD',
        scheduledAt: new Date('2026-08-06T10:00:00.000Z'),
        minimumPrice: '100',
        existingPlacement: { status: TelegramAdPlacementStatus.PUBLISHED },
      },
      {
        channelId: 'channel-1',
        state: 'SOLD',
        scheduledAt: new Date('2026-08-07T10:00:00.000Z'),
        minimumPrice: '75',
        existingPlacement: { status: TelegramAdPlacementStatus.COMPLETED },
      },
      {
        channelId: 'channel-1',
        state: 'AVAILABLE',
        scheduledAt: new Date('2026-08-09T10:00:00.000Z'),
        minimumPrice: '70',
        existingPlacement: null,
      },
    ]);

    const result = await service.channelAnalytics('user-1', 'channel-1', {
      dateFrom: '2026-08-01T00:00:00.000Z',
      dateTo: '2026-08-31T23:59:59.999Z',
    });

    expect(result.revenue.elapsedMinimumRevenue).toBe('175');
    expect(result.revenue.elapsedSoldRevenue).toBe('120');
    expect(result.revenue.elapsedRevenueGap).toBe('55');
  });

  it('uses elapsed inventory slots for plan revenue when a channel has no sales', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-08-08T12:00:00.000Z'));
    const { service, prisma } = createService();
    prisma.telegramChannel.findFirst.mockResolvedValueOnce({
      id: 'channel-1',
      workspaceId: 'ws-1',
      title: 'Channel One',
      username: 'one',
      timePosts: [],
    });
    prisma.telegramAdPriceSnapshot.findMany.mockResolvedValue([]);
    jest.spyOn(service as any, 'adAnalyticsDataset').mockResolvedValue({
      placements: [],
      payments: [],
      channels: [{ id: 'channel-1', title: 'Channel One', username: 'one' }],
    } as any);
    jest.spyOn(service as any, 'inventorySlotsForChannels').mockResolvedValue([
      {
        channelId: 'channel-1',
        state: 'PAST',
        scheduledAt: new Date('2026-08-06T10:00:00.000Z'),
        minimumPrice: '100',
        currency: 'UAH',
        existingPlacement: null,
      },
    ]);

    const result = await service.channelAnalytics('user-1', 'channel-1', {
      dateFrom: '2026-08-01T00:00:00.000Z',
      dateTo: '2026-08-31T23:59:59.999Z',
    });

    expect(result.revenue.currency).toBe('UAH');
    expect(result.revenue.elapsedMinimumRevenue).toBe('100');
    expect(result.revenue.elapsedSoldRevenue).toBe('0');
    expect(result.revenue.elapsedRevenueGap).toBe('100');
  });

  it('keeps availability stable when product prices are hydrated as strings', async () => {
    const { service, prisma } = createService();
    prisma.telegramChannel.findMany.mockResolvedValue([
      {
        id: 'channel-1',
        workspaceId: 'ws-1',
        title: 'Channel One',
        username: 'one',
        language: 'UTC',
        timePosts: [{ time: '12:00', position: 0 }],
      },
    ]);
    prisma.telegramAdSchedulePolicy.findMany.mockResolvedValue([
      {
        telegramChannelId: 'channel-1',
        timezone: 'UTC',
        expectedOrganicPostsPerDay: null,
        useWorkspaceDefault: false,
        organicPostsPerAdSlot: 1,
        slotStrategy: 'FIXED_TIMES',
        fallbackSlotTimes: ['10:00'],
        allowManualSlots: false,
        maxAdsPerDay: 3,
        minHoursBetweenAds: 0,
        minDaysBetweenAds: 0,
      },
    ]);
    prisma.telegramAdProduct.findMany.mockResolvedValue([
      {
        id: 'product-1',
        telegramChannelId: 'channel-1',
        topDurationMinutes: 60,
        defaultPricingMode: TelegramAdPricingMode.CPM,
        defaultCpm: decimal(12),
        currency: 'USD',
        defaultFixedPrice: '125.50',
        minimumPrice: '100.25',
      },
    ]);
    prisma.telegramAdSchedulePolicy.findFirst.mockResolvedValue({
      id: 'policy-1',
      workspaceId: 'ws-1',
      telegramChannelId: 'channel-1',
      timezone: 'UTC',
      autoFrequencyEnabled: true,
      expectedOrganicPostsPerDay: null,
      useWorkspaceDefault: false,
      organicPostsPerAdSlot: 1,
      maxAdsPerDay: 3,
      minHoursBetweenAds: 0,
      minDaysBetweenAds: 0,
      slotStrategy: 'BEFORE_ORGANIC_POST',
      fallbackSlotTimes: [],
      allowManualSlots: false,
      createdAt: new Date('2026-08-01T00:00:00.000Z'),
      updatedAt: new Date('2026-08-01T00:00:00.000Z'),
    });
    prisma.telegramPost.findMany.mockResolvedValue([
      {
        id: 'post-1',
        telegramChannelId: 'channel-1',
        telegramMessageId: '100',
        postDate: new Date('2026-08-01T08:00:00.000Z'),
      },
    ]);
    prisma.telegramAdSalePlacement.findMany.mockResolvedValue([]);
    prisma.telegramManagedPost.findMany.mockResolvedValue([]);

    mockPricingPreview(service);

    const result = await service.availability('user-1', {
      from: '2026-08-01T00:00:00.000Z',
      to: '2026-08-01T23:59:59.000Z',
      channelIds: ['channel-1'],
    });

    expect(result.slots[0]).toMatchObject({
      channelId: 'channel-1',
      recommendedPrice: '18',
      minimumPrice: '18',
      currency: 'USD',
    });
  });

  it('seeds default channel formats before listing products', async () => {
    const { service, prisma } = createService();
    prisma.telegramChannel.findFirst.mockResolvedValue({
      id: 'channel-1',
      workspaceId: 'ws-1',
      title: 'Channel One',
      username: 'one',
      adBaseCurrency: 'USD',
      timePosts: [],
    });
    prisma.telegramAdProduct.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'product-1',
          workspaceId: 'ws-1',
          telegramChannelId: 'channel-1',
          name: '1/24',
          description: null,
          topDurationMinutes: 60,
          feedDurationHours: 24,
          deleteAfterHours: 24,
          isPermanent: false,
          defaultPricingMode: TelegramAdPricingMode.CPM,
          defaultCpm: null,
          defaultFixedPrice: null,
          minimumPrice: null,
          currency: 'USD',
          isActive: true,
          position: 0,
          createdAt: new Date('2026-08-01T00:00:00.000Z'),
          updatedAt: new Date('2026-08-01T00:00:00.000Z'),
        },
      ]);
    prisma.telegramAdProduct.createMany.mockResolvedValue({ count: 4 });

    mockPricingPreview(service, {
      pricingWindowHours: 24,
      pricingWindowLabel: '24h placement',
      expectedViews: 300,
      recommendedPrice: '15',
    });

    const result = await service.listChannelProducts('user-1', 'channel-1');

    expect(prisma.telegramAdProduct.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skipDuplicates: true,
        data: expect.arrayContaining([
          expect.objectContaining({ name: '1/24' }),
          expect.objectContaining({ name: '1/48' }),
          expect.objectContaining({ name: '1/72' }),
          expect.objectContaining({
            name: 'No auto-delete',
            isPermanent: true,
          }),
        ]),
      }),
    );
    expect(result[0]?.name).toBe('1/24');
  });

  it('loads products for multiple channels in one workspace-scoped query', async () => {
    const { service, prisma } = createService();
    prisma.telegramChannel.findMany.mockResolvedValue([
      {
        id: 'channel-1',
        workspaceId: 'ws-1',
        adBaseCurrency: 'USD',
      },
      {
        id: 'channel-2',
        workspaceId: 'ws-1',
        adBaseCurrency: 'UAH',
      },
    ]);
    mockPricingPreview(service, {
      pricingWindowHours: 24,
      pricingWindowLabel: '24h placement',
      expectedViews: 300,
      recommendedPrice: '15',
    });
    prisma.telegramAdProduct.findMany.mockResolvedValue([
      {
        id: 'product-1',
        workspaceId: 'ws-1',
        telegramChannelId: 'channel-1',
        name: '1/24',
        description: null,
        topDurationMinutes: 60,
        feedDurationHours: 24,
        deleteAfterHours: 24,
        isPermanent: false,
        defaultPricingMode: TelegramAdPricingMode.CPM,
        defaultCpm: null,
        defaultFixedPrice: null,
        minimumPrice: null,
        currency: 'USD',
        isActive: true,
        position: 0,
        createdAt: new Date('2026-08-01T00:00:00.000Z'),
        updatedAt: new Date('2026-08-01T00:00:00.000Z'),
      },
    ]);

    const result = await service.listProductsByChannels('user-1', [
      'channel-1',
      'channel-2',
      'channel-1',
    ]);

    expect(prisma.telegramChannel.findMany).toHaveBeenCalledWith({
      where: {
        workspaceId: 'ws-1',
        id: { in: ['channel-1', 'channel-2'] },
      },
    });
    expect(prisma.telegramAdProduct.findMany).toHaveBeenCalledTimes(2);
    expect(prisma.telegramAdProduct.createMany).toHaveBeenCalledTimes(1);
    expect(Object.keys(result)).toEqual(['channel-1', 'channel-2']);
    expect(result['channel-1']).toHaveLength(1);
    expect(result['channel-2']).toEqual([]);
  });

  it('carries cadence across days but caps a busy day at the channel typical frequency', async () => {
    const { service, prisma } = createService();
    prisma.telegramChannel.findMany.mockResolvedValue([
      {
        id: 'channel-1',
        workspaceId: 'ws-1',
        title: 'Channel One',
        username: 'one',
        language: 'UTC',
        timePosts: [{ time: '12:00', position: 0 }],
      },
    ]);
    prisma.telegramAdProduct.findMany.mockResolvedValue([]);
    prisma.telegramAdSchedulePolicy.findFirst.mockResolvedValue({
      id: 'policy-1',
      workspaceId: 'ws-1',
      telegramChannelId: 'channel-1',
      timezone: 'UTC',
      autoFrequencyEnabled: true,
      expectedOrganicPostsPerDay: null,
      useWorkspaceDefault: false,
      organicPostsPerAdSlot: 3,
      maxAdsPerDay: 10,
      minHoursBetweenAds: 0,
      minDaysBetweenAds: 0,
      slotStrategy: 'BEFORE_ORGANIC_POST',
      fallbackSlotTimes: [],
      allowManualSlots: false,
      createdAt: new Date('2026-08-01T00:00:00.000Z'),
      updatedAt: new Date('2026-08-01T00:00:00.000Z'),
    });
    prisma.telegramPost.findMany.mockResolvedValue([
      {
        id: 'post-1',
        telegramChannelId: 'channel-1',
        telegramMessageId: '101',
        postDate: new Date('2026-07-31T08:00:00.000Z'),
      },
      {
        id: 'post-2',
        telegramChannelId: 'channel-1',
        telegramMessageId: '102',
        postDate: new Date('2026-07-31T14:00:00.000Z'),
      },
      {
        id: 'post-3',
        telegramChannelId: 'channel-1',
        telegramMessageId: '103',
        postDate: new Date('2026-08-01T08:00:00.000Z'),
      },
      {
        id: 'post-4',
        telegramChannelId: 'channel-1',
        telegramMessageId: '104',
        postDate: new Date('2026-08-01T12:00:00.000Z'),
      },
      {
        id: 'post-5',
        telegramChannelId: 'channel-1',
        telegramMessageId: '105',
        postDate: new Date('2026-08-01T16:00:00.000Z'),
      },
      {
        id: 'post-6',
        telegramChannelId: 'channel-1',
        telegramMessageId: '106',
        postDate: new Date('2026-08-01T20:00:00.000Z'),
      },
    ]);
    prisma.telegramAdSalePlacement.findMany.mockResolvedValue([]);
    prisma.telegramManagedPost.findMany.mockResolvedValue([]);

    mockPricingPreview(service);

    const result = await service.availability('user-1', {
      from: '2026-07-31T00:00:00.000Z',
      to: '2026-08-01T23:59:59.000Z',
      channelIds: ['channel-1'],
    });

    const slotsByDate = result.slots.reduce<Record<string, number>>(
      (acc, slot) => {
        acc[slot.date] = (acc[slot.date] ?? 0) + 1;
        return acc;
      },
      {},
    );

    expect(slotsByDate['2026-07-31'] ?? 0).toBe(1);
    expect(slotsByDate['2026-08-01'] ?? 0).toBe(1);
  });

  it('keeps slots for a slower selected channel by accumulating its daily posts', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-08-02T00:00:00.000Z'));
    const { service, prisma } = createService();
    prisma.telegramChannel.findMany.mockResolvedValue([
      {
        id: 'channel-business',
        workspaceId: 'ws-1',
        title: 'Business Patterns',
        username: 'business_patterns',
        language: 'UTC',
        adBaseCurrency: 'USD',
        timePosts: [{ time: '12:00', position: 0 }],
      },
    ]);
    prisma.telegramAdProduct.findMany.mockResolvedValue([]);
    prisma.telegramAdSchedulePolicy.findFirst.mockResolvedValue({
      id: 'policy-business',
      workspaceId: 'ws-1',
      telegramChannelId: 'channel-business',
      timezone: 'UTC',
      autoFrequencyEnabled: true,
      expectedOrganicPostsPerDay: null,
      useWorkspaceDefault: false,
      organicPostsPerAdSlot: 3,
      maxAdsPerDay: 10,
      minHoursBetweenAds: 0,
      minDaysBetweenAds: 0,
      slotStrategy: 'BEFORE_ORGANIC_POST',
      fallbackSlotTimes: [],
      allowManualSlots: false,
      createdAt: new Date('2026-08-01T00:00:00.000Z'),
      updatedAt: new Date('2026-08-01T00:00:00.000Z'),
    });
    prisma.telegramPost.findMany.mockResolvedValue([]);
    prisma.telegramAdSalePlacement.findMany.mockResolvedValue([]);
    prisma.telegramManagedPost.findMany.mockResolvedValue([]);

    mockPricingPreview(service);

    const result = await service.availability('user-1', {
      from: '2026-08-03T00:00:00.000Z',
      to: '2026-08-08T23:59:59.000Z',
      channelIds: ['channel-business'],
    });

    expect(result.slots.map((slot) => slot.date)).toEqual([
      '2026-08-03',
      '2026-08-04',
      '2026-08-05',
      '2026-08-06',
      '2026-08-07',
      '2026-08-08',
    ]);
    jest.useRealTimers();
  });

  it('shows sold placements without adding a missed slot on past sold days', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-09-01T00:00:00.000Z'));
    const { service, prisma } = createService();
    prisma.telegramChannel.findMany.mockResolvedValue([
      {
        id: 'channel-1',
        workspaceId: 'ws-1',
        title: 'Mentor',
        username: 'mentor',
        language: 'UTC',
        adBaseCurrency: 'USD',
        timePosts: [],
      },
    ]);
    prisma.telegramAdProduct.findMany.mockResolvedValue([]);
    prisma.telegramAdSchedulePolicy.findFirst.mockResolvedValue({
      id: 'policy-1',
      workspaceId: 'ws-1',
      telegramChannelId: 'channel-1',
      timezone: 'UTC',
      autoFrequencyEnabled: true,
      expectedOrganicPostsPerDay: null,
      useWorkspaceDefault: false,
      organicPostsPerAdSlot: 3,
      maxAdsPerDay: 1,
      minHoursBetweenAds: 0,
      minDaysBetweenAds: 0,
      slotStrategy: 'BEFORE_ORGANIC_POST',
      fallbackSlotTimes: [],
      allowManualSlots: false,
      createdAt: new Date('2026-08-01T00:00:00.000Z'),
      updatedAt: new Date('2026-08-01T00:00:00.000Z'),
    });
    prisma.telegramPost.findMany.mockResolvedValue([]);
    prisma.telegramManagedPost.findMany.mockResolvedValue([]);
    prisma.telegramAdSalePlacement.findMany.mockResolvedValue([
      makePlacement({
        id: 'placement-18',
        telegramAdSaleId: 'sale-18',
        status: TelegramAdPlacementStatus.PUBLISHED,
        scheduledAt: new Date('2026-08-31T18:00:00.000Z'),
      }),
      makePlacement({
        id: 'placement-20',
        telegramAdSaleId: 'sale-20',
        status: TelegramAdPlacementStatus.PUBLISHED,
        scheduledAt: new Date('2026-08-31T20:00:00.000Z'),
      }),
    ]);
    mockPricingPreview(service);

    const result = await service.availability('user-1', {
      from: '2026-08-31T00:00:00.000Z',
      to: '2026-08-31T23:59:59.000Z',
      channelIds: ['channel-1'],
    });

    const daySlots = result.slots.filter((slot) => slot.date === '2026-08-31');
    expect(daySlots.filter((slot) => slot.existingPlacement)).toHaveLength(2);
    expect(daySlots).toHaveLength(2);
    expect(daySlots.some((slot) => slot.state === 'PAST')).toBe(false);
    jest.useRealTimers();
  });

  it('offers an extra future slot even when cadence produced no slots', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-08-01T00:00:00.000Z'));
    const { service, prisma } = createService();
    prisma.telegramChannel.findMany.mockResolvedValue([
      {
        id: 'channel-1',
        workspaceId: 'ws-1',
        title: 'Mentor',
        username: 'mentor',
        language: 'UTC',
        adBaseCurrency: 'USD',
        timePosts: [],
      },
    ]);
    prisma.telegramAdProduct.findMany.mockResolvedValue([]);
    prisma.telegramAdSchedulePolicy.findFirst.mockResolvedValue({
      id: 'policy-1',
      workspaceId: 'ws-1',
      telegramChannelId: 'channel-1',
      timezone: 'UTC',
      autoFrequencyEnabled: true,
      expectedOrganicPostsPerDay: null,
      useWorkspaceDefault: false,
      organicPostsPerAdSlot: 3,
      maxAdsPerDay: 1,
      minHoursBetweenAds: 0,
      minDaysBetweenAds: 0,
      slotStrategy: 'BEFORE_ORGANIC_POST',
      fallbackSlotTimes: [],
      allowManualSlots: false,
      createdAt: new Date('2026-08-01T00:00:00.000Z'),
      updatedAt: new Date('2026-08-01T00:00:00.000Z'),
    });
    prisma.telegramPost.findMany.mockResolvedValue([]);
    prisma.telegramManagedPost.findMany.mockResolvedValue([]);
    prisma.telegramAdSalePlacement.findMany.mockResolvedValue([
      makePlacement({
        id: 'placement-18',
        telegramAdSaleId: 'sale-18',
        status: TelegramAdPlacementStatus.PUBLISHED,
        scheduledAt: new Date('2026-08-31T18:00:00.000Z'),
      }),
    ]);
    mockPricingPreview(service);

    const result = await service.availability('user-1', {
      from: '2026-08-31T00:00:00.000Z',
      to: '2026-08-31T23:59:59.000Z',
      channelIds: ['channel-1'],
    });

    const daySlots = result.slots.filter((slot) => slot.date === '2026-08-31');
    expect(daySlots.filter((slot) => slot.existingPlacement)).toHaveLength(1);
    expect(daySlots.some((slot) => slot.state === 'AVAILABLE')).toBe(true);
    jest.useRealTimers();
  });

  it('projects future ad slots from posting cadence when future organic posts are not scheduled yet', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-08-02T00:00:00.000Z'));
    const { service, prisma } = createService();
    prisma.telegramChannel.findMany.mockResolvedValue([
      {
        id: 'channel-1',
        workspaceId: 'ws-1',
        title: 'Channel One',
        username: 'one',
        language: 'UTC',
        adBaseCurrency: 'USD',
        timePosts: [
          { time: '08:00', position: 0 },
          { time: '12:00', position: 1 },
          { time: '16:00', position: 2 },
        ],
      },
    ]);
    prisma.telegramAdProduct.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'product-1',
          telegramChannelId: 'channel-1',
          topDurationMinutes: 60,
          defaultPricingMode: TelegramAdPricingMode.CPM,
          defaultCpm: decimal(12),
          currency: 'USD',
          defaultFixedPrice: null,
          minimumPrice: null,
          isActive: true,
          position: 0,
        },
      ]);
    prisma.telegramAdProduct.createMany.mockResolvedValue({ count: 3 });
    prisma.telegramAdSchedulePolicy.findFirst.mockResolvedValue({
      id: 'policy-1',
      workspaceId: 'ws-1',
      telegramChannelId: 'channel-1',
      timezone: 'UTC',
      autoFrequencyEnabled: true,
      expectedOrganicPostsPerDay: null,
      useWorkspaceDefault: false,
      organicPostsPerAdSlot: 3,
      maxAdsPerDay: 10,
      minHoursBetweenAds: 0,
      minDaysBetweenAds: 0,
      slotStrategy: 'BEFORE_ORGANIC_POST',
      fallbackSlotTimes: [],
      allowManualSlots: false,
      createdAt: new Date('2026-08-01T00:00:00.000Z'),
      updatedAt: new Date('2026-08-01T00:00:00.000Z'),
    });
    prisma.telegramPost.findMany.mockResolvedValue([
      {
        id: 'post-1',
        telegramChannelId: 'channel-1',
        telegramMessageId: '101',
        postDate: new Date('2026-08-01T08:00:00.000Z'),
      },
      {
        id: 'post-2',
        telegramChannelId: 'channel-1',
        telegramMessageId: '102',
        postDate: new Date('2026-08-01T12:00:00.000Z'),
      },
      {
        id: 'post-3',
        telegramChannelId: 'channel-1',
        telegramMessageId: '103',
        postDate: new Date('2026-08-01T16:00:00.000Z'),
      },
    ]);
    prisma.telegramAdSalePlacement.findMany.mockResolvedValue([]);
    prisma.telegramManagedPost.findMany.mockResolvedValue([]);

    mockPricingPreview(service);

    const result = await service.availability('user-1', {
      from: '2026-08-03T00:00:00.000Z',
      to: '2026-08-05T23:59:59.000Z',
      channelIds: ['channel-1'],
    });

    const slotsByDate = result.slots.reduce<Record<string, number>>(
      (acc, slot) => {
        acc[slot.date] = (acc[slot.date] ?? 0) + 1;
        return acc;
      },
      {},
    );

    expect(slotsByDate['2026-08-03'] ?? 0).toBe(1);
    expect(slotsByDate['2026-08-04'] ?? 0).toBe(1);
    expect(slotsByDate['2026-08-05'] ?? 0).toBe(1);
    jest.useRealTimers();
  });

  it('keeps the final local day availability when the request to-date is midnight UTC for that local day', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-08-02T20:00:00.000Z'));
    const { service, prisma } = createService();
    prisma.telegramChannel.findMany.mockResolvedValue([
      {
        id: 'channel-1',
        workspaceId: 'ws-1',
        title: 'Channel One',
        username: 'one',
        language: 'UTC',
        timePosts: [{ time: '12:00', position: 0 }],
      },
    ]);
    prisma.telegramAdProduct.findMany.mockResolvedValue([]);
    prisma.telegramAdSchedulePolicy.findFirst.mockResolvedValue({
      id: 'policy-1',
      workspaceId: 'ws-1',
      telegramChannelId: 'channel-1',
      timezone: 'Europe/Warsaw',
      autoFrequencyEnabled: true,
      expectedOrganicPostsPerDay: null,
      useWorkspaceDefault: false,
      organicPostsPerAdSlot: 3,
      maxAdsPerDay: 10,
      minHoursBetweenAds: 0,
      minDaysBetweenAds: 0,
      slotStrategy: 'BEFORE_ORGANIC_POST',
      fallbackSlotTimes: [],
      allowManualSlots: false,
      createdAt: new Date('2026-08-01T00:00:00.000Z'),
      updatedAt: new Date('2026-08-01T00:00:00.000Z'),
    });
    prisma.telegramPost.findMany.mockResolvedValue([
      {
        id: 'post-1',
        telegramChannelId: 'channel-1',
        telegramMessageId: '101',
        postDate: new Date('2026-08-02T04:15:00.000Z'),
      },
      {
        id: 'post-2',
        telegramChannelId: 'channel-1',
        telegramMessageId: '102',
        postDate: new Date('2026-08-02T08:15:00.000Z'),
      },
      {
        id: 'post-3',
        telegramChannelId: 'channel-1',
        telegramMessageId: '103',
        postDate: new Date('2026-08-02T13:15:00.000Z'),
      },
      {
        id: 'post-4',
        telegramChannelId: 'channel-1',
        telegramMessageId: '104',
        postDate: new Date('2026-08-02T15:30:00.000Z'),
      },
    ]);
    prisma.telegramAdSalePlacement.findMany.mockResolvedValue([]);
    prisma.telegramManagedPost.findMany.mockResolvedValue([]);

    mockPricingPreview(service);

    const result = await service.availability('user-1', {
      from: '2026-08-01T22:00:00.000Z',
      to: '2026-08-01T22:00:00.000Z',
      channelIds: ['channel-1'],
    });

    expect(
      result.summaries.find(
        (summary) =>
          summary.channelId === 'channel-1' && summary.date === '2026-08-02',
      ),
    ).toMatchObject({
      organicPostsCountForDay: 4,
      adsCountForDay: 1,
    });
    expect(
      result.slots.filter(
        (slot) => slot.channelId === 'channel-1' && slot.date === '2026-08-02',
      ),
    ).toHaveLength(1);
    expect(
      result.slots.find(
        (slot) => slot.channelId === 'channel-1' && slot.date === '2026-08-02',
      )?.state,
    ).toBe('AVAILABLE');
    jest.useRealTimers();
  });
  it('syncs a placement from a confirmed managed Telegram publication without invoking publish', async () => {
    const { service, prisma } = createService();
    const publishedAt = new Date('2026-11-17T10:00:00.000Z');
    prisma.telegramAdSalePlacement.findFirst.mockResolvedValue({
      ...makePlacement({ status: TelegramAdPlacementStatus.SCHEDULED }),
      managedPost: {
        workspaceId: 'ws-1',
        telegramChannelId: 'channel-1',
        status: TelegramManagedPostStatus.PUBLISHED,
        telegramIdVerificationStatus: 'VERIFIED',
        publishedAt,
        telegramMessageIds: ['remote-message-1'],
        telegramPostId: 'telegram-post-1',
      },
    });
    prisma.telegramAdSalePlacement.updateMany.mockResolvedValue({ count: 1 });
    const getSale = jest
      .spyOn(service, 'getSale')
      .mockResolvedValue({ id: 'sale-1' } as any);

    await service.reconcilePublishedPlacement('user-1', 'sale-1', 'placement-1');

    expect(prisma.telegramAdSalePlacement.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'placement-1',
          workspaceId: 'ws-1',
          telegramAdSaleId: 'sale-1',
          status: { in: ['DRAFT', 'RESERVED', 'SCHEDULED'] },
        }),
        data: expect.objectContaining({
          status: TelegramAdPlacementStatus.PUBLISHED,
          publishedAt,
          telegramPostId: 'telegram-post-1',
        }),
      }),
    );
    expect(getSale).toHaveBeenCalledWith('user-1', 'sale-1');
  });

  it('refuses placement sync unless Telegram publication is confirmed', async () => {
    const { service, prisma } = createService();
    prisma.telegramAdSalePlacement.findFirst.mockResolvedValue({
      ...makePlacement(),
      managedPost: {
        status: TelegramManagedPostStatus.FAILED,
        publishedAt: null,
        telegramMessageIds: [],
      },
    });
    await expect(
      service.reconcilePublishedPlacement('user-1', 'sale-1', 'placement-1'),
    ).rejects.toThrow('confirmed and Telegram-verified publication');
    expect(prisma.telegramAdSalePlacement.updateMany).not.toHaveBeenCalled();
  });
});
