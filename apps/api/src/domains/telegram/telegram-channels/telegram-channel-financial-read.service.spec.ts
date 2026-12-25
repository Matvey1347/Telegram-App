import { linkedChannelPayment } from './telegram-channel-ad-sale-revenue.test-fixture';
import { TelegramChannelFinancialReadService } from './telegram-channel-financial-read.service';

describe('TelegramChannelFinancialReadService', () => {
  it('values multiple network summaries and their price windows with one stored rate lookup', async () => {
    const getRate = jest.fn().mockImplementation((from: string) => from === 'USD' ? 41 : null);
    const prepareRateSource = jest.fn().mockResolvedValue({ getRate });
    const service = new TelegramChannelFinancialReadService({} as never, { prepareRateSource } as never, {} as never);
    const snapshots = [
      {
        currency: 'USD', totalAdSpend: 18, avgCpa: 0.5,
        assetEconomics: {
          currency: 'USD', revenue: 20,
          formatPricing: { currency: 'USD', cpm: 3, h24: { estimatedPrice: 6, expectedViews: 2000 } },
        },
      },
      { currency: 'EUR', totalAdSpend: 10, campaignsCount: 2 },
    ];

    await expect(service.displaySnapshots('workspace', 'UAH', snapshots)).resolves.toEqual([
      {
        currency: 'UAH', totalAdSpend: 738, avgCpa: 20.5,
        assetEconomics: {
          currency: 'UAH', revenue: 820,
          formatPricing: { currency: 'UAH', cpm: 123, h24: { estimatedPrice: 246, expectedViews: 2000 } },
        },
      },
      { currency: 'EUR', totalAdSpend: 10, campaignsCount: 2, rateNote: 'Exchange rate unavailable' },
    ]);
    expect(snapshots[0].assetEconomics?.formatPricing.h24.estimatedPrice).toBe(6);
    expect(prepareRateSource).toHaveBeenCalledTimes(1);
    expect(getRate.mock.calls).toEqual([['USD', 'UAH'], ['EUR', 'UAH']]);
  });

  it('values the overview and keeps a marked original purchase when its dated rate is missing', async () => {
    const date = new Date('2026-07-26T08:00:00Z');
    const conversion = {
      prepareRateSource: jest.fn().mockResolvedValue({ getRate: () => 41 }),
      prepareHistoricalRateSources: jest.fn().mockResolvedValue(new Map()),
    };
    const service = new TelegramChannelFinancialReadService({} as never, conversion as never, {} as never);

    await expect(service.displaySummary('workspace', {
      currency: 'USD', totalAdSpend: 18, avgCpa: 0.5,
    }, 'UAH', { id: 'purchase', amount: 10, currency: 'EUR', date })).resolves.toEqual({
      totalAdSpend: { amount: '738', currency: 'UAH' },
      avgCpa: { amount: '20.5', currency: 'UAH' },
      acquisitionCost: { amount: '10', currency: 'EUR', rateUnavailable: true },
    });
    expect(conversion.prepareRateSource).toHaveBeenCalledWith('workspace', undefined, { refreshMissing: false });
    expect(conversion.prepareHistoricalRateSources).toHaveBeenCalledWith('workspace', [date]);
  });

  it('values card economics and base CPM together without changing native settings', async () => {
    const prepareRateSource = jest.fn().mockResolvedValue({ getRate: (from: string) => from === 'USD' ? 40 : null });
    const service = new TelegramChannelFinancialReadService({} as never, { prepareRateSource } as never, {} as never);
    const assetEconomics = {
      currency: 'USD', invested: 20, revenue: 10,
      formatPricing: { currency: 'USD', cpm: 3, h24: { estimatedPrice: 3 } },
    };

    await expect(service.displayCards('workspace', 'UAH', [
      { assetEconomics, adBaseCpm: '3', adBaseCurrency: 'EUR' },
      { adBaseCpm: '2', adBaseCurrency: 'USD' },
    ])).resolves.toEqual([
      {
        displayAssetEconomics: {
          currency: 'UAH', invested: 800, revenue: 400,
          formatPricing: { currency: 'UAH', cpm: 120, h24: { estimatedPrice: 120 } },
        },
        displayAdBaseCpm: { amount: '3', currency: 'EUR', rateUnavailable: true },
      },
      { displayAssetEconomics: undefined, displayAdBaseCpm: { amount: '80', currency: 'UAH' } },
    ]);
    expect(assetEconomics).toMatchObject({ currency: 'USD', invested: 20, formatPricing: { currency: 'USD', h24: { estimatedPrice: 3 } } });
    expect(prepareRateSource).toHaveBeenCalledTimes(1);
  });

  it('loads every financial, pricing, and currency source once for repeated 100-channel derivations', async () => {
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      adCampaign: { findMany: jest.fn().mockResolvedValue([]) },
      telegramInviteLink: { findMany: jest.fn().mockResolvedValue([]) },
      transaction: { findMany: jest.fn().mockResolvedValue([]) },
      telegramAdSalePayment: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      workspace: {
        findUnique: jest.fn().mockResolvedValue({ primaryCurrency: 'USD' }),
      },
    };
    const rateSource = {
      getRateMetadata: jest.fn(),
      getRate: jest.fn().mockResolvedValue(2),
      convertCurrency: jest.fn(),
    };
    const currency = {
      prepareRateSource: jest.fn().mockResolvedValue(rateSource),
    };
    const pricing = {
      windowsForChannels: jest.fn().mockResolvedValue(new Map()),
    };
    const service = new TelegramChannelFinancialReadService(
      prisma as never,
      currency as never,
      pricing as never,
    );
    const channels = Array.from({ length: 100 }, (_, index) => ({
      id: `channel-${index}`,
      currentSubscribersCount: index + 1,
      kpiCurrency: 'USD',
      adBaseCpm: 100,
      adBaseCurrency: 'USD',
      audienceSnapshots: [],
    }));

    const prepared = await service.prepareChannelFinancialSummaryPreview(
      'workspace-1',
      channels,
    );
    const usd = await prepared.build(channels, { targetCurrency: 'USD' });
    const uah = await prepared.build(channels, { targetCurrency: 'UAH' });

    expect(usd.size).toBe(100);
    expect(uah.size).toBe(100);
    expect(usd.get('channel-0')?.assetEconomics).toMatchObject({
      currency: 'USD',
    });
    expect(uah.get('channel-0')?.assetEconomics).toMatchObject({
      currency: 'UAH',
    });
    expect(prisma.adCampaign.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.telegramInviteLink.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.transaction.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.telegramAdSalePayment.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.workspace.findUnique).toHaveBeenCalledTimes(1);
    expect(pricing.windowsForChannels).toHaveBeenCalledTimes(1);
    expect(currency.prepareRateSource).toHaveBeenCalledTimes(1);
    expect(prisma.adCampaign.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: 'workspace-1',
          telegramChannelId: {
            in: channels.map((channel) => channel.id),
          },
        }),
      }),
    );
  });

  it('uses linked ledger transactions for purchase price, ad spend, and revenue', async () => {
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      adCampaignBotInviteLink: { findMany: async () => [] },
      adCampaign: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'campaign-1',
            telegramChannelId: 'channel-1',
            priceInPrimaryCurrency: 999_999,
            currency: 'UAH',
            price: 999_999,
            status: 'finished',
            joinedCount: 0,
            newSubscribers: 0,
            cappedActiveSubscribersFromAd: null,
            activeSubscribersFromAd: null,
            activeRate: null,
            retention7d: null,
          },
        ]),
      },
      telegramInviteLink: {
        findMany: jest.fn().mockResolvedValue([
          {
            telegramChannelId: 'channel-1',
            adCampaignId: 'campaign-1',
            joinedCount: 0,
            requestedCount: 281,
          },
        ]),
      },
      telegramAdSalePayment: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      transaction: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'purchase-1',
            telegramChannelId: null,
            type: 'expense',
            amount: 21_000,
            currency: 'UAH',
            amountInPrimaryCurrency: 468.72,
            categoryRef: { key: 'buy_channels', name: 'Buy channels' },
            adCampaign: null,
          },
          {
            id: 'ad-expense-1',
            telegramChannelId: 'channel-1',
            type: 'expense',
            amount: 11_400,
            currency: 'UAH',
            amountInPrimaryCurrency: 255.29,
            categoryRef: { key: 'advertising', name: 'Advertising' },
            adCampaign: null,
          },
          {
            id: 'revenue-1',
            telegramChannelId: 'channel-1',
            type: 'income',
            amount: 8_000,
            currency: 'UAH',
            amountInPrimaryCurrency: 179.1,
            categoryRef: {
              key: 'channel_advertising_revenue',
              name: 'Channel advertising revenue',
            },
            adCampaign: null,
          },
        ]),
      },
      workspace: {
        findUnique: jest.fn().mockResolvedValue({ primaryCurrency: 'USD' }),
      },
    };
    const currency = {
      getRate: jest.fn(),
      convertCurrency: jest.fn(),
    };
    const preparedRateSource = {
      getRateMetadata: jest.fn(),
      getRate: currency.getRate,
      convertCurrency: currency.convertCurrency,
    };
    const currencyService = {
      ...currency,
      prepareRateSource: jest.fn().mockResolvedValue(preparedRateSource),
    };
    const service = new TelegramChannelFinancialReadService(
      prisma as never,
      currencyService as never,
      { windowsForChannels: jest.fn().mockResolvedValue(new Map()) } as never,
    );

    const summaries = await service.buildChannelFinancialSummaryPreview(
      'workspace-1',
      [
        {
          id: 'channel-1',
          purchaseTransactionId: 'purchase-1',
          currentSubscribersCount: 1_000,
          ownViewsPerPost: 10_000,
          adBaseCpm: null,
          kpiCurrency: 'UAH',
          targetCpa: 9,
          stopCpaFrom: 12,
          audienceSnapshots: [],
        },
      ],
    );

    expect(prisma.transaction.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: 'workspace-1',
          OR: expect.arrayContaining([
            { telegramChannelId: { in: ['channel-1'] } },
            { id: { in: ['purchase-1'] } },
            {
              adCampaign: {
                telegramChannelId: { in: ['channel-1'] },
                excludeFromAnalytics: false,
              },
            },
          ]),
        }),
      }),
    );
    expect(summaries.get('channel-1')).toMatchObject({
      acquisitionCost: 21_000,
      totalAdSpend: 11_400,
      totalSpend: 32_400,
      currency: 'UAH',
      totalAttributedSubscribers: 281,
      avgCpa: 11_400 / 281,
      kpiStatus: 'bad',
      assetEconomics: {
        currency: 'UAH',
        purchasePrice: 21_000,
        adSpend: 11_400,
        invested: 32_400,
        revenue: 8_000,
      },
    });

    const normalized = await service.buildChannelFinancialSummaryPreview(
      'workspace-1',
      [
        {
          id: 'channel-1',
          purchaseTransactionId: 'purchase-1',
          currentSubscribersCount: 1_000,
          ownViewsPerPost: 10_000,
          adBaseCpm: null,
          kpiCurrency: 'UAH',
          targetCpa: 9,
          stopCpaFrom: 12,
          audienceSnapshots: [],
        },
      ],
      { normalizeToPrimaryCurrency: true },
    );
    expect(normalized.get('channel-1')?.assetEconomics).toMatchObject({
      currency: 'USD',
      purchasePrice: 468.72,
      adSpend: 255.29,
      invested: 724.01,
      revenue: 179.1,
    });
  });

  it('counts every active ad-sale allocation and falls back from zero own views for ad pricing', async () => {
    const allocations = Array.from({ length: 13 }, (_, index) =>
      linkedChannelPayment({
        id: `payment-${index}`,
        amount: 60,
        currency: 'UAH',
        amountInPrimaryCurrency: 1.35,
        recognitionAt: new Date('2026-09-04T10:00:00Z'),
      }),
    );
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      adCampaign: { findMany: jest.fn().mockResolvedValue([]) },
      telegramInviteLink: { findMany: jest.fn().mockResolvedValue([]) },
      transaction: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'ad-sale-transaction-visible-on-channel',
            telegramChannelId: 'channel-1',
            type: 'income',
            amount: 60,
            currency: 'UAH',
            amountInPrimaryCurrency: 1.35,
            categoryRef: {
              key: 'channel_advertising_revenue',
              name: 'Channel advertising revenue',
            },
            adCampaign: null,
            telegramAdSalePayment: { id: 'payment-1' },
          },
        ]),
      },
      telegramAdSalePayment: {
        findMany: jest.fn().mockResolvedValue(allocations),
      },
      workspace: {
        findUnique: jest.fn().mockResolvedValue({ primaryCurrency: 'UAH' }),
      },
    };
    const service = new TelegramChannelFinancialReadService(
      prisma as never,
      {
        prepareRateSource: jest.fn().mockResolvedValue({
          convertCurrency: jest.fn(),
          getRateMetadata: jest.fn(),
          getRate: jest.fn(),
        }),
      } as never,
      {
        windowsForChannels: jest.fn().mockResolvedValue(
          new Map([
            [
              'channel-1',
              {
                h24: {
                  expectedViews: 124,
                  postsSampleCount: 3,
                  dataQuality: 'READY',
                },
                h48: {
                  expectedViews: 168,
                  postsSampleCount: 3,
                  dataQuality: 'READY',
                },
                h72: {
                  expectedViews: 178,
                  postsSampleCount: 3,
                  dataQuality: 'READY',
                },
                permanent: {
                  expectedViews: 244,
                  postsSampleCount: 3,
                  dataQuality: 'READY',
                },
              },
            ],
          ]),
        ),
      } as never,
    );

    const summaries = await service.buildChannelFinancialSummaryPreview(
      'workspace-1',
      [
        {
          id: 'channel-1',
          currentSubscribersCount: 7_719,
          ownViewsPerPost: 0,
          adBaseCpm: 300,
          adBaseCurrency: 'UAH',
          audienceSnapshots: [
            { activeSubscribersEstimate: 563, viewRate: 7.3 },
          ],
        },
      ],
    );

    const economics = summaries.get('channel-1')?.assetEconomics as {
      revenue: number;
      estimatedAdPrice: number;
      formatPricing: {
        h24: { estimatedPrice: number };
        permanent: { expectedViews: number; estimatedPrice: number };
      };
    };
    expect(economics.revenue).toBe(780);
    expect(economics.estimatedAdPrice).toBeCloseTo(37.2);
    expect(economics.formatPricing.h24.estimatedPrice).toBeCloseTo(37.2);
    expect(economics.formatPricing.permanent).toMatchObject({
      expectedViews: 244,
      estimatedPrice: 73.2,
    });
  });
});
