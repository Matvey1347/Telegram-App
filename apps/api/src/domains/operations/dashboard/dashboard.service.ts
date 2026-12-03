import type { DashboardRequestPrice } from '@telegram-system/shared';
import { ForbiddenException, Injectable } from '@nestjs/common';
import {
  inviteLinkJoinedSubscribers,
  sumInviteLinkAttributedSubscribers,
  sumInviteLinkJoinedSubscribers,
} from '../../../common/analytics/invite-link-metrics';
import {
  CurrencyConversionService,
  type PreparedCurrencyRateSource,
} from '../../../common/currency-conversion.service';
import { resolveChannelKpiStatus } from '../../../common/analytics/channel-financial-summary';
import { iconToResolvedEmoji } from '../../../common/icons/resolved-emoji';
import { WorkspaceService } from '../../../common/workspace.service';
import { MemberFinanceReadService } from '../../finance/member-finance/member-finance-read.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import {
  dashboardDateRange,
  dashboardIsoDay,
  dashboardPeriodDays,
} from './dashboard-period';
import { buildChannelBreakEven } from './dashboard-channel-break-even';
import { DashboardInsightsReadService } from './dashboard-insights-read.service';
import { dashboardSpendingMix, summarizeDashboardTraffic } from './dashboard-insights';
import { DashboardReadService } from './dashboard-read.service';
import { buildDashboardTrend } from './dashboard-trend';
import { valueDashboardTransactions } from './dashboard-transaction-valuation';
import {
  buildDashboardCategoryBreakdown,
  buildDashboardCashFlowBreakdown,
  isDashboardAdvertisingRevenueTransaction,
  isDashboardBalanceAdjustmentTransaction,
  isDashboardInvestmentTransaction,
  isDashboardRevenueTransaction,
  revenuePerActiveSubscriber,
} from './dashboard-financial-metrics';
import {
  canReadChannelBreakEven,
  dashboardReadAccess,
  filterDashboardSurface,
  type DashboardReadAccess,
} from './dashboard-surface';

const dec = (v: unknown) => Number(v ?? 0);
type DashboardCampaign = Awaited<
  ReturnType<DashboardReadService['load']>
>['periodCampaigns'][number];
type DatedDashboardCampaign = Pick<
  DashboardCampaign,
  'placementDate' | 'startedAt' | 'createdAt'
>;

@Injectable()
export class DashboardService {
  constructor(
    private readonly workspaceService: WorkspaceService,
    private readonly conversionService: CurrencyConversionService,
    private readonly reads: DashboardReadService,
    private readonly authorization?: WorkspaceAuthorizationService,
    private readonly insights?: DashboardInsightsReadService,
    private readonly memberFinance?: MemberFinanceReadService,
  ) {}

  async summary(
    userId: string,
    input?: { dateFrom?: string; dateTo?: string },
    headlineOnly = false,
  ) {
    const authorization = this.authorization;
    if (!authorization) {
      const workspaceId =
        await this.workspaceService.resolveWorkspaceIdForUser(userId);
      const { from, to } = dashboardDateRange(input);
      return this.buildSummary(workspaceId, from, to);
    }
    const context = await authorization.require(userId, 'dashboard.view');
    const { from, to } = dashboardDateRange(input);
    const access = dashboardReadAccess(
      context.featureIds,
      context.permissionKeys,
      context.isOwner,
    );
    const summary = await this.buildSummary(
      context.workspaceId,
      from,
      to,
      access,
      headlineOnly,
    );
    return filterDashboardSurface({
      ...summary,
      canEditDashboardRequestPrice: context.isOwner || context.permissionKeys.includes('finance.manage'),
    }, access, context.featureIds);
  }

  async setRequestPrice(userId: string, price: DashboardRequestPrice) {
    const context = await this.authorization?.require(userId, 'finance.manage');
    if (!context || !canReadChannelBreakEven(dashboardReadAccess(
      context.featureIds, context.permissionKeys, context.isOwner,
    )) || (!context.isOwner && !context.permissionKeys.includes('dashboard.view'))) {
      throw new ForbiddenException();
    }
    return this.reads.setRequestPrice(context.workspaceId, price);
  }

  async summaryForWorkspace(workspaceId: string) {
    const { from, to } = dashboardDateRange();
    return this.buildSummary(workspaceId, from, to);
  }

  private async buildSummary(
    workspaceId: string,
    from: Date,
    to: Date,
    access?: DashboardReadAccess,
    headlineOnly = false,
  ) {
    const insights = headlineOnly ? undefined : this.insights;
    const insightsResult = Promise.all([
      insights && access?.sales ? insights.salesForPeriod(workspaceId, from, to, access.finance) : undefined,
      insights && access?.traffic ? insights.trafficForPeriod(workspaceId, from, to) : undefined,
      canReadChannelBreakEven(access) ? insights?.subscriberChangeForPeriod(workspaceId, from, to) : undefined,
      canReadChannelBreakEven(access) ? insights?.mutualPromotionForPeriod(workspaceId, from, to) : undefined,
    ]);
    const [[salesMix, trafficLinks, subscriberChanges, promotionArrivals], dashboardData, reinvestedEarningsForPeriod] = await Promise.all([
      insightsResult,
      access
        ? this.reads.load(workspaceId, from, to, access)
        : this.reads.load(workspaceId, from, to),
      access?.finance
        ? this.memberFinance?.retainedEarningsForPeriod(workspaceId, from, to)
        : undefined,
    ]);
    const {
      workspace,
      periodTransactions,
      periodCampaigns: periodCampaignsRaw,
      channels,
      members,
      accountRows: nativeAccountRows,
      campaignStatusCounts,
      campaignsCount,
      hypothesisStatusCounts,
      totalInvestedPrimary,
      operatingProfitAllTime,
      cumulativeBeforePeriod,
      revenueByChannel,
      periodInvestments,
    } = dashboardData;

    let preparedRateSource: Promise<PreparedCurrencyRateSource> | undefined;
    const currentRateSource = () =>
      (preparedRateSource ??=
        this.conversionService.prepareRateSource(workspaceId));
    const valuedPeriodTransactions = await valueDashboardTransactions({
      transactions: periodTransactions,
      primaryCurrency: workspace.primaryCurrency,
      workspaceId,
      conversionService: this.conversionService,
    });
    const periodRevenueTransactions = valuedPeriodTransactions.filter(
      isDashboardRevenueTransaction,
    );
    const periodExpenseTransactions = valuedPeriodTransactions.filter(
      (transaction) =>
        transaction.type === 'expense' &&
        !isDashboardInvestmentTransaction(transaction) &&
        !isDashboardBalanceAdjustmentTransaction(transaction),
    );
    const periodInvestmentTransactions = valuedPeriodTransactions.filter(
      isDashboardInvestmentTransaction,
    );
    const valuedPeriodInvestments = await valueDashboardTransactions({
      transactions: periodInvestments,
      primaryCurrency: workspace.primaryCurrency,
      workspaceId,
      conversionService: this.conversionService,
    });
    const excludedBalanceAdjustmentTransactions =
      valuedPeriodTransactions.filter((transaction) =>
        isDashboardBalanceAdjustmentTransaction(transaction),
      );
    const cashFlowBreakdown = buildDashboardCashFlowBreakdown(
      periodRevenueTransactions,
      periodExpenseTransactions,
      excludedBalanceAdjustmentTransactions,
    );
    const campaignDate = (campaign: DatedDashboardCampaign) =>
      campaign.placementDate ?? campaign.startedAt ?? campaign.createdAt;

    const income = periodRevenueTransactions.reduce(
      (a, t) => a + dec(t.amountInPrimaryCurrency),
      0,
    );
    const expenses = periodExpenseTransactions.reduce(
      (a, t) => a + dec(t.amountInPrimaryCurrency),
      0,
    );
    const investedForPeriod = valuedPeriodInvestments.reduce(
      (sum, investment) =>
        sum +
        dec(investment.amountInPrimaryCurrency) *
          (investment.movementType === 'WITHDRAWAL' ? -1 : 1),
      0,
    );
    const investmentBreakdownForPeriod = [
      'EXTERNAL',
      'SALARY',
      'REINVESTMENT',
    ].map((origin) => {
      const rows = valuedPeriodInvestments.filter(
        (investment) => investment.origin === origin,
      );
      return {
        origin,
        amount: rows.reduce(
          (sum, investment) =>
            sum +
            dec(investment.amountInPrimaryCurrency) *
              (investment.movementType === 'WITHDRAWAL' ? -1 : 1),
          0,
        ),
        movements: rows.map((investment) => ({
          id: investment.id,
          date: investment.date.toISOString(),
          amountInPrimaryCurrency:
            dec(investment.amountInPrimaryCurrency) *
            (investment.movementType === 'WITHDRAWAL' ? -1 : 1),
          amount: dec(investment.amount),
          currency: investment.currency,
          movementType: investment.movementType,
          notes: investment.notes,
          member: {
            id: investment.workspaceMember.id,
            name: investment.workspaceMember.user.name,
            avatarPresentation: iconToResolvedEmoji(
              investment.workspaceMember.avatarIcon,
            ),
          },
          account: investment.account,
        })),
      };
    });
    const remainingToBreakEven = Math.max(
      0,
      totalInvestedPrimary - operatingProfitAllTime,
    );
    const periodDays = dashboardPeriodDays(from, to);
    const projectedMonthlyProfit = ((income - expenses) / periodDays) * 30;
    const projectedPaybackMonths =
      projectedMonthlyProfit > 0
        ? remainingToBreakEven / projectedMonthlyProfit
        : null;
    const adSpend = periodCampaignsRaw.reduce(
      (a, c) => a + dec(c.priceInPrimaryCurrency),
      0,
    );
    const selectedInviteLinkIds = periodCampaignsRaw
      .map((campaign) => String(campaign.telegramInviteLinkId || '').trim())
      .filter(Boolean);
    const selectedInviteLinks = await this.reads.loadSelectedInviteLinks(
      workspaceId,
      selectedInviteLinkIds,
    );
    const selectedInviteLinksById = new Map(
      selectedInviteLinks.map((link) => [
        link.id,
        inviteLinkJoinedSubscribers(link),
      ]),
    );
    const campaignJoinedCount = (campaign: DashboardCampaign) => {
      const selectedLinkId = String(campaign.telegramInviteLinkId || '').trim();
      if (selectedLinkId && selectedInviteLinksById.has(selectedLinkId)) {
        return Number(selectedInviteLinksById.get(selectedLinkId) || 0);
      }

      const linkedJoined = sumInviteLinkJoinedSubscribers(campaign.inviteLinks);
      return Math.max(Number(campaign.joinedCount || 0), linkedJoined);
    };
    const convertCurrency = async (
      amount: number,
      fromCurrency: string,
      toCurrency: string,
    ) => {
      if (fromCurrency === toCurrency) return amount;
      return (await currentRateSource()).convertCurrency(
        amount,
        fromCurrency,
        toCurrency,
      );
    };
    const campaignsWithMtprotoMetrics = await Promise.all(
      periodCampaignsRaw.map(async (campaign) => {
        const joinedCount = campaignJoinedCount(campaign);
        const attributedCount = Math.max(
          joinedCount,
          sumInviteLinkAttributedSubscribers(campaign.inviteLinks),
        );
        const cpa =
          attributedCount > 0
            ? dec(campaign.priceInPrimaryCurrency) / attributedCount
            : null;
        const campaignCurrency = String(campaign.currency || '').toUpperCase();
        const kpiCurrency = String(
          campaign.telegramChannel?.kpiCurrency || campaignCurrency,
        ).toUpperCase();
        const nativeCost = dec(campaign.price);
        const costInKpiCurrency =
          campaignCurrency === kpiCurrency
            ? nativeCost
            : await convertCurrency(nativeCost, campaignCurrency, kpiCurrency);
        const cpaInKpiCurrency =
          costInKpiCurrency != null && attributedCount > 0
            ? costInKpiCurrency / attributedCount
            : null;
        return {
          ...campaign,
          joinedCount,
          attributedCount,
          leftCount: null,
          netGrowthCount: null,
          cpa,
          overallStatus: resolveChannelKpiStatus({
            avgCpa: cpaInKpiCurrency,
            targetCpaFrom: campaign.telegramChannel?.targetCpaFrom,
            targetCpa: campaign.telegramChannel?.targetCpa,
            acceptableCpaFrom: campaign.telegramChannel?.acceptableCpaFrom,
            acceptableCpa: campaign.telegramChannel?.acceptableCpa,
            stopCpaFrom: campaign.telegramChannel?.stopCpaFrom,
            stopCpa: campaign.telegramChannel?.stopCpa,
          }),
          attributionSource: 'mtproto_invite_link_usage',
        };
      }),
    );
    const periodCampaigns = campaignsWithMtprotoMetrics;
    const totalJoined = periodCampaigns.reduce(
      (sum, campaign) => sum + campaign.joinedCount,
      0,
    );
    const cpas = periodCampaigns.map((c) => dec(c.cpa)).filter((x) => x > 0);
    const rankedCampaigns = periodCampaigns.filter(
      (campaign) =>
        campaign.joinedCount > 0 &&
        dec(campaign.priceInPrimaryCurrency) > 0 &&
        campaign.cpa !== null,
    );

    const accountRows = await Promise.all(
      nativeAccountRows.map(async ({ account, balance }) => {
        const primary = await convertCurrency(
          balance,
          account.currency,
          workspace.primaryCurrency,
        );
        const secondary = await convertCurrency(
          balance,
          account.currency,
          workspace.secondaryCurrency,
        );
        return { account, balance, primary, secondary };
      }),
    );

    const totalBalancePrimary = accountRows.reduce(
      (a, row) => a + dec(row.primary),
      0,
    );
    const totalBalanceSecondary = accountRows.reduce(
      (a, row) => a + dec(row.secondary),
      0,
    );

    const dailyTrend = buildDashboardTrend({
      from,
      to,
      cumulativeBeforePeriod,
      revenue: periodRevenueTransactions,
      expenses: periodExpenseTransactions,
      investments: periodInvestmentTransactions,
      campaigns: periodCampaigns.map((campaign) => ({
        date: campaignDate(campaign),
        priceInPrimaryCurrency: campaign.priceInPrimaryCurrency,
        joinedCount: campaign.joinedCount,
      })),
    });

    const channelAdMap = new Map<
      string,
      {
        id: string;
        title: string;
        username?: string | null;
        photoUrl?: string | null;
        spend: number;
        joined: number;
        campaigns: number;
      }
    >();
    for (const campaign of periodCampaigns) {
      const channel = campaign.telegramChannel;
      const current = channelAdMap.get(channel.id) ?? {
        id: channel.id,
        title: channel.title,
        username: channel.username,
        photoUrl: channel.photoUrl,
        spend: 0,
        joined: 0,
        campaigns: 0,
      };
      current.spend += dec(campaign.priceInPrimaryCurrency);
      current.joined += campaign.joinedCount;
      current.campaigns += 1;
      channelAdMap.set(channel.id, current);
    }

    const revenueByChannelId = new Map<
      string,
      { allTimeRevenue: number; periodRevenue: number }
    >(
      [...revenueByChannel].map(([channelId, allTimeRevenue]) => [
        channelId,
        { allTimeRevenue, periodRevenue: 0 },
      ]),
    );
    for (const transaction of periodRevenueTransactions) {
      const channelId = transaction.telegramChannelId;
      if (!channelId) continue;
      const current = revenueByChannelId.get(channelId) ?? {
        allTimeRevenue: 0,
        periodRevenue: 0,
      };
      current.periodRevenue += dec(transaction.amountInPrimaryCurrency);
      revenueByChannelId.set(channelId, current);
    }

    const ownChannels = channels.filter(
      (channel) => channel.adminLinks.length > 0,
    );
    const externalChannels = channels.filter(
      (channel) => channel.adminLinks.length === 0,
    );
    const totalSubscribers = ownChannels.reduce((sum, channel) => {
      const latest = channel.audienceSnapshots[0];
      return (
        sum +
        Number(latest?.subscribersCount ?? channel.currentSubscribersCount ?? 0)
      );
    }, 0);
    const activeSubscribersEstimate = ownChannels.reduce((sum, channel) => {
      const latest = channel.audienceSnapshots[0];
      return sum + Number(latest?.activeSubscribersEstimate ?? 0);
    }, 0);
    const incomePerActiveSubscriber = revenuePerActiveSubscriber(
      cashFlowBreakdown.income.channels,
      activeSubscribersEstimate,
    );
    const anomalousChannelsCount = ownChannels.filter(
      (channel) => channel.audienceSnapshots[0]?.hasExternalTrafficAnomaly,
    ).length;
    const adQualityCounts = periodCampaigns.reduce<Record<string, number>>(
      (acc, campaign) => {
        const key = campaign.overallStatus || 'unknown';
        acc[key] = (acc[key] ?? 0) + 1;
        return acc;
      },
      {},
    );
    const campaignCosts = access?.finance
      ? periodCampaignsRaw.filter((campaign) => !campaign.excludeFromAnalytics)
      : [];
    const folderCosts = access?.finance
      ? periodExpenseTransactions.filter(
          (transaction) => transaction.mutualPromotionParticipantId && !transaction.adCampaignId,
        )
      : [];

    const spendingMix = dashboardSpendingMix(periodExpenseTransactions);

    return {
      period: {
        dateFrom: dashboardIsoDay(from),
        dateTo: dashboardIsoDay(to),
      },
      totalBalancePrimary,
      totalBalanceSecondary,
      primaryCurrency: workspace.primaryCurrency,
      secondaryCurrency: workspace.secondaryCurrency,
      incomeForPeriod: income,
      incomeBreakdownForPeriod: cashFlowBreakdown.income,
      excludedBalanceAdjustmentsForPeriod:
        cashFlowBreakdown.excludedBalanceAdjustments,
      revenuePerActiveSubscriber: incomePerActiveSubscriber,
      expensesForPeriod: expenses,
      expensesBreakdownForPeriod: cashFlowBreakdown.expenses,
      spendingMix,
      salesMix,
      dashboardRequestPrice: canReadChannelBreakEven(access) &&
        workspace.dashboardRequestPrice != null &&
        workspace.dashboardRequestPriceCurrency === workspace.primaryCurrency
        ? { amount: Number(workspace.dashboardRequestPrice), currency: workspace.primaryCurrency }
        : null,
      channelBreakEven: subscriberChanges && trafficLinks
        ? buildChannelBreakEven({
            workspaceId,
            channels: ownChannels,
            revenue: periodRevenueTransactions,
            trafficLinks,
            promotionArrivals,
            subscriberChanges,
          })
        : undefined,
      trafficSources: trafficLinks && summarizeDashboardTraffic(trafficLinks, {
        FOLDERS: folderCosts.length
          ? folderCosts.reduce((sum, transaction) => sum + dec(transaction.amountInPrimaryCurrency), 0)
          : null,
        AD_CAMPAIGNS: campaignCosts.length
          ? campaignCosts.reduce((sum, campaign) => sum + dec(campaign.priceInPrimaryCurrency), 0)
          : null,
      }),
      profitForPeriod: income - expenses,
      advertisingRevenueForPeriod: periodRevenueTransactions.reduce(
        (sum, transaction) => isDashboardAdvertisingRevenueTransaction(transaction, workspaceId)
          ? sum + dec(transaction.amountInPrimaryCurrency)
          : sum,
        0,
      ),
      investedCapital: totalInvestedPrimary,
      investedCapitalForPeriod: investedForPeriod,
      investmentBreakdownForPeriod,
      reinvestedEarningsForPeriod,
      operatingProfitAllTime,
      remainingToBreakEven,
      projectedMonthlyProfit,
      projectedPaybackMonths,
      revenueTransactionsCount: periodRevenueTransactions.length,
      channelsWithRevenueCount: new Set(
        periodRevenueTransactions
          .map((transaction) => transaction.telegramChannelId)
          .filter(Boolean),
      ).size,
      adSpendForPeriod: adSpend,
      totalJoinedFromAds: totalJoined,
      averageCPA: cpas.length
        ? cpas.reduce((a, b) => a + b, 0) / cpas.length
        : null,
      campaignsCount,
      periodCampaignsCount: periodCampaigns.length,
      telegramChannelsCount: channels.length,
      ownChannelsCount: ownChannels.length,
      externalChannelsCount: externalChannels.length,
      workspaceMembersCount: members,
      totalSubscribers,
      activeSubscribersEstimate,
      anomalousChannelsCount,
      dailyTrend,
      categoryBreakdown: buildDashboardCategoryBreakdown([
        ...periodRevenueTransactions,
        ...periodExpenseTransactions,
        ...periodInvestmentTransactions,
        ...excludedBalanceAdjustmentTransactions,
      ]),
      accountBalances: accountRows
        .map((row) => ({
          id: row.account.id,
          name: row.account.name,
          currency: row.account.currency,
          iconId: row.account.iconId,
          icon: row.account.icon,
          iconPresentation: iconToResolvedEmoji(row.account.icon),
          balance: row.balance,
          primary: row.primary,
          secondary: row.secondary,
        }))
        .sort((a, b) => dec(b.primary) - dec(a.primary)),
      channelPerformance: [...channelAdMap.values()]
        .map((channel) => {
          const revenue = revenueByChannelId.get(channel.id);
          const acquisitionCost = ownChannels.find(
            (ownChannel) => ownChannel.id === channel.id,
          )?.purchaseTransaction
            ? dec(
                ownChannels.find((ownChannel) => ownChannel.id === channel.id)
                  ?.purchaseTransaction?.amountInPrimaryCurrency,
              )
            : 0;
          const remaining = Math.max(
            0,
            acquisitionCost - dec(revenue?.allTimeRevenue),
          );
          const periodNet = dec(revenue?.periodRevenue) - channel.spend;
          const monthlyNet = (periodNet / periodDays) * 30;
          return {
            ...channel,
            revenue: dec(revenue?.periodRevenue),
            allTimeRevenue: dec(revenue?.allTimeRevenue),
            acquisitionCost,
            net: periodNet,
            remainingToBreakEven: remaining,
            projectedPaybackMonths:
              monthlyNet > 0 ? remaining / monthlyNet : null,
            cpa: channel.joined > 0 ? channel.spend / channel.joined : null,
          };
        })
        .sort((a, b) => dec(b.net) - dec(a.net))
        .slice(0, 6),
      topOwnChannels: ownChannels
        .map((channel) => {
          const latest = channel.audienceSnapshots[0];
          return {
            id: channel.id,
            title: channel.title,
            username: channel.username,
            photoUrl: channel.photoUrl,
            iconPresentation: iconToResolvedEmoji(channel.presentationIcon),
            subscribers: Number(
              latest?.subscribersCount ?? channel.currentSubscribersCount ?? 0,
            ),
            activeSubscribers: Number(latest?.activeSubscribersEstimate ?? 0),
            viewRate: latest?.viewRate ?? null,
            dataQuality: latest?.dataQuality ?? 'unknown',
          };
        })
        .sort((a, b) => b.subscribers - a.subscribers)
        .slice(0, 6),
      campaignStatusCounts,
      adQualityCounts,
      hypothesisStatusCounts,
      bestCampaigns: [...rankedCampaigns]
        .sort((a, b) => dec(a.cpa) - dec(b.cpa))
        .slice(0, 5),
      worstCampaigns: [...rankedCampaigns]
        .sort((a, b) => dec(b.cpa) - dec(a.cpa))
        .slice(0, 5),
    };
  }
}
