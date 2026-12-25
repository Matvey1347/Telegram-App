import {
  utcDateKey,
  zonedDateTimeToUtc,
} from '../telegram-ad-sales/domain/timezone';
import { Injectable } from '@nestjs/common';
import {
  loadChannelAdSaleRevenue,
  valueChannelAdSaleRevenue,
} from './telegram-channel-ad-sale-revenue';
import { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { valueCurrentMoney, valueDatedMoney } from '../../../common/value-dated-money';
import { valueChannelSummarySnapshots } from './telegram-channel-financial-summary-display';
import { narrowCampaignLinks } from '../../growth/ad-campaigns/ad-campaign-effective-windows';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramChannelAdPricingReadService } from './telegram-channel-ad-pricing-read.service';
import type { TelegramChannelFinancialPreviewInput } from './telegram-channel-financial-read.types';
import {
  prepareTelegramChannelFinancialSummaries,
  type PreparedTelegramChannelFinancialSummaries,
  type TelegramChannelFinancialSummaryOptions,
} from './telegram-channel-financial-summary-preparation';

@Injectable()
export class TelegramChannelFinancialReadService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly currencyConversionService: CurrencyConversionService,
    private readonly adPricingReadService: TelegramChannelAdPricingReadService,
  ) {}

  displaySnapshots(workspaceId: string, currency: string, summaries: Record<string, unknown>[]) {
    return valueChannelSummarySnapshots(this.currencyConversionService, workspaceId, currency, summaries);
  }

  async displayCards(workspaceId: string, currency: string, cards: ReadonlyArray<{
    assetEconomics?: unknown;
    adBaseCpm: { toString(): string } | null;
    adBaseCurrency: string;
  }>) {
    const baseCpm: Array<{ amount: string | number | null; currency: string; rateNote?: string }> = cards.map((card) => ({
      amount: card.adBaseCpm?.toString() ?? null,
      currency: card.adBaseCurrency,
    }));
    const snapshots = await valueChannelSummarySnapshots(
      this.currencyConversionService, workspaceId, currency,
      cards.map(({ assetEconomics }) => ({ assetEconomics })),
      baseCpm.map((object) => ({ object, fields: ['amount'], labelCurrency: true })),
    );
    return snapshots.map(({ assetEconomics }, index) => {
      const { amount, currency, rateNote } = baseCpm[index];
      return {
        displayAssetEconomics: assetEconomics,
        displayAdBaseCpm: amount == null ? null : {
          amount: String(amount), currency,
          ...(rateNote ? { rateUnavailable: true } : {}),
        },
      };
    });
  }

  async displaySummary(
    workspaceId: string,
    summary: Record<string, unknown>,
    currency: string,
    purchase?: { id: string; date: Date; currency: string; amount: { toString(): string } } | null,
  ) {
    const source = String(summary.currency ?? currency);
    const fields = ['acquisitionCost', 'totalSpend', 'totalAdSpend', 'avgCpa', 'activeCpa'];
    const available = fields.filter((field) => summary[field] != null);
    const values = await valueCurrentMoney(this.currencyConversionService, workspaceId, currency,
      available.map((field) => ({ amount: String(summary[field]), currency: source })),
    );
    const display = Object.fromEntries(available.map((field, index) => [field, values[index]]));
    if (purchase && !display.acquisitionCost) {
      const amounts = await valueDatedMoney(this.currencyConversionService, workspaceId, currency, [
        { ...purchase, amount: purchase.amount.toString() },
      ]);
      display.acquisitionCost = amounts.get(purchase.id)!;
    }
    return display;
  }

  public async buildChannelFinancialSummaryPreview(
    workspaceId: string,
    channels: TelegramChannelFinancialPreviewInput[],
    options: TelegramChannelFinancialSummaryOptions = {},
  ) {
    const prepared = await this.prepareChannelFinancialSummaryPreview(
      workspaceId,
      channels,
    );
    return prepared.build(channels, options);
  }

  public async prepareChannelFinancialSummaryPreview(
    workspaceId: string,
    channels: TelegramChannelFinancialPreviewInput[],
  ): Promise<PreparedTelegramChannelFinancialSummaries> {
    if (!channels.length) {
      return { build: () => Promise.resolve(new Map()) };
    }
    const channelIds = [...new Set(channels.map((channel) => channel.id))];
    const purchaseTransactionIds = [
      ...new Set(
        channels
          .map((channel) => channel.purchaseTransactionId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const [
      campaigns,
      inviteLinks,
      transactions,
      adSaleAllocations,
      workspace,
      pricingWindowsByChannel,
    ] = await Promise.all([
      this.prisma.adCampaign.findMany({
        where: {
          workspaceId,
          telegramChannelId: { in: channelIds },
          excludeFromAnalytics: false,
        },
        select: {
          id: true,
          telegramChannelId: true,
          startedAt: true,
          placementDate: true,
          priceInPrimaryCurrency: true,
          currency: true,
          price: true,
          status: true,
          joinedCount: true,
          newSubscribers: true,
          cappedActiveSubscribersFromAd: true,
          activeSubscribersFromAd: true,
          activeRate: true,
          retention7d: true,
        },
      }),
      this.prisma.telegramInviteLink.findMany({
        where: {
          workspaceId,
          telegramChannelId: { in: channelIds },
          adCampaignId: { not: null },
        },
        select: {
          id: true,
          telegramChannelId: true,
          adCampaignId: true,
          joinedCount: true,
          requestedCount: true,
        },
      }),
      this.prisma.transaction.findMany({
        where: {
          workspaceId,
          deletedAt: null,
          OR: [
            { telegramChannelId: { in: channelIds } },
            { id: { in: purchaseTransactionIds } },
            {
              adCampaign: {
                telegramChannelId: { in: channelIds },
                excludeFromAnalytics: false,
              },
            },
          ],
        },
        select: {
          id: true,
          telegramChannelId: true,
          type: true,
          amount: true,
          currency: true,
          amountInPrimaryCurrency: true,
          categoryRef: { select: { key: true, name: true } },
          adCampaign: {
            select: { telegramChannelId: true },
          },
          telegramAdSalePayment: { select: { id: true } },
        },
      }),
      loadChannelAdSaleRevenue(this.prisma, workspaceId, channelIds),
      this.prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { primaryCurrency: true, timezone: true },
      }),
      this.adPricingReadService.windowsForChannels(workspaceId, channels),
    ]);
    const linksByCampaign = new Map<string, typeof inviteLinks>();
    for (const link of inviteLinks) {
      if (!link.adCampaignId) continue;
      const links = linksByCampaign.get(link.adCampaignId);
      if (links) links.push(link);
      else linksByCampaign.set(link.adCampaignId, [link]);
    }
    const countedCampaigns = await narrowCampaignLinks(
      this.prisma,
      campaigns.map((campaign) => ({ ...campaign, inviteLinks: linksByCampaign.get(campaign.id) ?? [] })),
    );
    let rateSourcePromise: ReturnType<
      CurrencyConversionService['prepareRateSource']
    > | null = null;
    const rateSource = {
      getRate: async (fromCurrency: string, toCurrency: string) => {
        rateSourcePromise ??=
          this.currencyConversionService.prepareRateSource(workspaceId);
        return (await rateSourcePromise).getRate(fromCurrency, toCurrency);
      },
    };
    const timezone = workspace?.timezone ?? 'UTC';
    const day = utcDateKey(new Date(), timezone);
    const nextDay = new Date(Date.parse(day) + 86_400_000)
      .toISOString()
      .slice(0, 10);
    const tomorrow = zonedDateTimeToUtc(nextDay, '00:00', timezone);
    return prepareTelegramChannelFinancialSummaries({
      channels,
      campaigns: countedCampaigns,
      transactions,
      adSaleAllocations: await valueChannelAdSaleRevenue(
        adSaleAllocations.filter((allocation) => allocation.date < tomorrow),
        workspaceId,
        workspace?.primaryCurrency ?? 'USD',
        this.currencyConversionService,
      ),
      primaryCurrency: workspace?.primaryCurrency ?? 'USD',
      pricingWindowsByChannel,
      rateSource,
    });
  }

  public async calculateAdAnalysisMetrics(
    workspaceId: string,
    channelId: string,
    postLimit = 20,
    price?: number | null,
  ) {
    const posts = await this.prisma.telegramPost.findMany({
      where: {
        workspaceId,
        telegramChannelId: channelId,
        excludeFromAnalytics: false,
      },
      orderBy: { postDate: 'desc' },
      take: Math.max(1, Math.min(200, postLimit)),
      select: {
        viewsCount: true,
        reactionsCount: true,
        forwardsCount: true,
      },
    });
    const average = (values: Array<number | null>) => {
      const present = values.filter((value): value is number => value != null);
      return present.length
        ? present.reduce((sum, value) => sum + value, 0) / present.length
        : null;
    };
    const avgViews = average(posts.map((post) => post.viewsCount));
    const avgReactions = average(posts.map((post) => post.reactionsCount));
    const avgForwards = average(posts.map((post) => post.forwardsCount));
    return {
      postsCount: posts.length,
      avgViews,
      avgReactions,
      avgForwards,
      cpm:
        price != null && avgViews != null && avgViews > 0
          ? (price / avgViews) * 1000
          : null,
    };
  }
}
