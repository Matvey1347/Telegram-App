import { loadDashboardLinkedRevenue } from './dashboard-linked-revenue-read';
import type { DashboardRequestPrice } from '@telegram-system/shared';
import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { Prisma, TransactionType } from '@prisma/client';
import { WorkspaceService } from '../../../common/workspace.service';
import { COUNTED_LINK_SELECT, countCampaignLinks, loadDashboardCampaignInputs } from '../../growth/ad-campaigns/ad-campaign-effective-windows';
import { PrismaService } from '../../../prisma/prisma.service';
import { CurrencyConversionService } from '../../../common/currency-conversion.service';
import {
  canReadChannelBreakEven,
  type DashboardReadAccess,
} from './dashboard-surface';
import { adSaleRecognitionReceiptSelect } from '../../telegram/telegram-ad-sales/domain/ad-sale-revenue-recognition';
import {
  dashboardDateForCalendar,
  dashboardRecognitionPeriodWhere,
  dashboardRecognitionRange,
} from './dashboard-ad-sale-recognition';

const dec = (value: unknown) => Number(value ?? 0);
const REVENUE_CATEGORY_KEY = 'channel_advertising_revenue';

/** Stored per-campaign analytics the dashboard neither counts nor shows; reading it costs several ms per few hundred rows. */
const CAMPAIGN_ANALYTICS_OMIT = {
  cpm: true, subscribersBefore: true, avgViewsBefore: true, avgReactionsBefore: true,
  subscribersAfter24h: true, subscribersAfter48h: true, subscribersAfter72h: true, subscribersAfter7d: true,
  subscribersAfter30d: true, avgViewsAfter: true, avgReactionsAfter: true, clicksAfter: true,
  newSubscribers: true, activeSubscribersFromAd: true, activeCpa: true, activeRate: true,
  rawActiveSubscribersFromAd: true, rawViewRateAfter: true, cappedActiveSubscribersFromAd: true,
  cappedActiveRate: true, cappedActiveCpa: true, cappedViewRateAfter: true, adDataQuality: true,
  adDataQualityReason: true, hasViewAnomaly: true, hasSubscriberBasePollution: true, unsub24h: true,
  unsub48h: true, unsub72h: true, unsub7d: true, unsub30d: true, retention24h: true, retention48h: true,
  retention72h: true, retention7d: true, retention30d: true, cpaStatus: true, activeCpaStatus: true,
  retentionStatus: true, decisionText: true, analyticsNotes: true, analyticsLastCalculatedAt: true,
  analyticsLastAutoSyncedAt: true, analyticsLastManualSyncedAt: true,
} as const satisfies Prisma.AdCampaignOmit;

function normalizedCategory(value: string | null | undefined) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_');
}

export function campaignPeriodWhere(
  workspaceId: string,
  from: Date,
  to: Date,
): Prisma.AdCampaignWhereInput {
  const range = { gte: from, lte: to };
  return {
    workspaceId,
    OR: [
      { placementDate: range },
      { placementDate: null, startedAt: range },
      { placementDate: null, startedAt: null, createdAt: range },
    ],
  };
}

@Injectable()
export class DashboardReadService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly conversion: CurrencyConversionService,
  ) {}

  async calendarTimezone(workspaceId: string) {
    const workspace = await this.prisma.workspace.findUniqueOrThrow({
      where: { id: workspaceId },
      select: { timezone: true },
    });
    return workspace.timezone;
  }

  async setRequestPrice(workspaceId: string, price: DashboardRequestPrice) {
    if (new Prisma.Decimal(price.amount).decimalPlaces() > 6) {
      throw new BadRequestException('Request price supports up to 6 decimal places.');
    }
    const data = {
      dashboardRequestPrice: price.amount,
      dashboardRequestPriceCurrency: price.currency,
    };
    const updated = await this.prisma.workspace.updateMany({
      where: {
        id: workspaceId,
        primaryCurrency: price.currency,
        OR: [
          { dashboardRequestPrice: null },
          { dashboardRequestPrice: { not: price.amount } },
          { dashboardRequestPriceCurrency: null },
          { dashboardRequestPriceCurrency: { not: price.currency } },
        ],
      },
      data,
    });
    if (updated.count === 0) {
      const matching = await this.prisma.workspace.findFirst({
        where: { id: workspaceId, primaryCurrency: price.currency, ...data },
        select: { id: true },
      });
      if (!matching) throw new ConflictException('Dashboard price or currency changed. Refresh and try again.');
    }
    return price;
  }

  /**
   * Independent of the other dashboard reads, so `load` runs it alongside all of them.
   * Its two reads can briefly disagree if campaigns or windows change concurrently.
   */
  private async loadPeriodCampaigns(workspaceId: string, from: Date, to: Date) {
    // The slowest dashboard read: it is sent first, before the other queries are prepared.
    const [inputs, campaigns] = await Promise.all([
      loadDashboardCampaignInputs(this.prisma, workspaceId, from, to),
      this.prisma.adCampaign.findMany({
        where: campaignPeriodWhere(workspaceId, from, to),
        omit: CAMPAIGN_ANALYTICS_OMIT,
        include: {
          inviteLinks: { select: COUNTED_LINK_SELECT },
          telegramChannel: {
            select: {
              id: true,
              title: true,
              username: true,
              photoUrl: true,
              kpiCurrency: true,
              targetCpaFrom: true,
              targetCpa: true,
              acceptableCpaFrom: true,
              acceptableCpa: true,
              stopCpaFrom: true,
              stopCpa: true,
            },
          },
          promo: { select: { title: true } },
        },
      }),
    ]);
    return countCampaignLinks(this.prisma, workspaceId, campaigns, inputs.windows, inputs.botLinkIds);
  }

  async load(
    workspaceId: string,
    from: Date,
    to: Date,
    access: DashboardReadAccess = {
      finance: true,
      advertising: true,
      channels: true,
      members: true,
    },
  ) {
    const workspace = access.finance
      ? await this.prisma.workspace.findUniqueOrThrow({
          where: { id: workspaceId },
          select: {
            primaryCurrency: true,
            secondaryCurrency: true,
            timezone: true,
            ...(canReadChannelBreakEven(access)
              ? {
                  dashboardRequestPrice: true,
                  dashboardRequestPriceCurrency: true,
                }
              : {}),
          },
        })
      : {
          primaryCurrency: '',
          secondaryCurrency: '',
          timezone: 'UTC',
          dashboardRequestPrice: null,
          dashboardRequestPriceCurrency: null,
        };
    const period = dashboardRecognitionRange(from, to, workspace.timezone);
    const periodCampaigns = access.advertising
      ? this.loadPeriodCampaigns(workspaceId, period.gte, period.lte)
      : Promise.resolve([]);
    // Awaited last; another read failing first must not leave this rejection unhandled.
    periodCampaigns.catch(() => undefined);
    const [
      accounts,
      periodTransactions,
      campaignStatuses,
      channels,
      hypothesisStatuses,
      members,
      categories,
      legacyCategories,
      transactionBalances,
      outgoingTransfers,
      incomingTransfers,
      totalInvestments,
      investmentsBeforePeriod,
      periodInvestments,
    ] = await Promise.all([
      access.finance
        ? this.prisma.account.findMany({
            where: {
              workspaceId,
              isActive: true,
              deletedAt: null,
              OR: [
                { assignedMemberId: null },
                { assignedMember: { isHidden: false } },
              ],
            },
            include: {
              assignedMember: WorkspaceService.assignedMemberInclude,
              icon: {
                select: {
                  id: true,
                  type: true,
                  name: true,
                  emoji: true,
                  imageUrl: true,
                },
              },
            },
          })
        : Promise.resolve([] as any[]),
      access.finance
        ? this.prisma.transaction.findMany({
            where: dashboardRecognitionPeriodWhere(workspaceId, period),
            select: {
              ...adSaleRecognitionReceiptSelect,
              description: true,
              telegramChannelId: true,
              telegramAdSalePaymentReversal: { select: { id: true } },
              adCampaignId: true,
              mutualPromotionParticipantId: true,
              category: true,
              categoryId: true,
              icon: {
                select: {
                  id: true,
                  type: true,
                  name: true,
                  emoji: true,
                  imageUrl: true,
                },
              },
              account: {
                select: {
                  id: true,
                  name: true,
                  currency: true,
                  icon: {
                    select: {
                      id: true,
                      type: true,
                      name: true,
                      emoji: true,
                      imageUrl: true,
                    },
                  },
                },
              },
              telegramChannel: {
                select: {
                  id: true,
                  title: true,
                  photoUrl: true,
                },
              },
              categoryRef: {
                select: {
                  key: true,
                  name: true,
                  iconId: true,
                  icon: {
                    select: {
                      id: true,
                      type: true,
                      name: true,
                      emoji: true,
                      imageUrl: true,
                    },
                  },
                },
              },
            },
          })
        : Promise.resolve([]),
      access.advertising
        ? this.prisma.adCampaign.groupBy({
            by: ['status'],
            where: { workspaceId },
            _count: { _all: true },
          })
        : Promise.resolve([] as any[]),
      access.channels
        ? this.prisma.telegramChannel.findMany({
            where: { workspaceId, archivedAt: null },
            select: {
              id: true,
              title: true,
              username: true,
              photoUrl: true,
              presentationIcon: {
                select: { id: true, type: true, name: true, emoji: true },
              },
              currentSubscribersCount: true,
              isActive: true,
              purchaseTransaction: access.finance
                ? {
                    select: {
                      id: true,
                      amountInPrimaryCurrency: true,
                      date: true,
                    },
                  }
                : false,
              adminLinks: { select: { id: true }, take: 1 },
              audienceSnapshots: {
                where: { collectedAt: { lte: period.lte } },
                orderBy: { collectedAt: 'desc' },
                take: 1,
                select: {
                  subscribersCount: true,
                  activeSubscribersEstimate: true,
                  viewRate: true,
                  dataQuality: true,
                  hasExternalTrafficAnomaly: true,
                },
              },
            },
          })
        : Promise.resolve([]),
      access.advertising
        ? this.prisma.adHypothesis.groupBy({
            by: ['status'],
            where: { workspaceId },
            _count: { _all: true },
          })
        : Promise.resolve([] as any[]),
      access.members
        ? this.prisma.workspaceMember.count({ where: { workspaceId } })
        : Promise.resolve(0),
      access.finance
        ? this.prisma.transactionCategory.findMany({
            where: { workspaceId },
            select: { id: true, key: true, name: true },
          })
        : Promise.resolve([] as any[]),
      access.finance
        ? this.prisma.transaction.groupBy({
            by: ['category'],
            where: { workspaceId, deletedAt: null, categoryId: null },
          })
        : Promise.resolve([] as any[]),
      access.finance
        ? this.prisma.transaction.groupBy({
            by: ['accountId', 'type'],
            where: { workspaceId, deletedAt: null },
            _sum: { amount: true },
          })
        : Promise.resolve([] as any[]),
      access.finance
        ? this.prisma.transfer.groupBy({
            by: ['fromAccountId'],
            where: { workspaceId, deletedAt: null },
            _sum: { fromAmount: true },
          })
        : Promise.resolve([] as any[]),
      access.finance
        ? this.prisma.transfer.groupBy({
            by: ['toAccountId'],
            where: { workspaceId, deletedAt: null },
            _sum: { toAmount: true },
          })
        : Promise.resolve([] as any[]),
      access.finance
        ? this.prisma.investment.groupBy({
            by: ['origin', 'movementType'],
            where: { workspaceId },
            _sum: { amountInPrimaryCurrency: true },
          })
        : Promise.resolve([] as any[]),
      access.finance
        ? this.prisma.investment.groupBy({
            by: ['origin', 'movementType'],
            where: { workspaceId, date: { lt: period.gte } },
            _sum: { amountInPrimaryCurrency: true },
          })
        : Promise.resolve([] as any[]),
      access.finance
        ? this.prisma.investment.findMany({
            where: { workspaceId, date: period },
            select: {
              id: true,
              date: true,
              amount: true,
              currency: true,
              amountInPrimaryCurrency: true,
              origin: true,
              movementType: true,
              notes: true,
              workspaceMember: {
                select: {
                  id: true,
                  avatarIcon: {
                    select: {
                      id: true,
                      type: true,
                      name: true,
                      emoji: true,
                      imageUrl: true,
                    },
                  },
                  user: { select: { name: true } },
                },
              },
              account: { select: { id: true, name: true, currency: true } },
            },
            orderBy: [{ date: 'desc' }, { id: 'desc' }],
          })
        : Promise.resolve([] as any[]),
    ]);

    const revenueCategoryIds = categories
      .filter(
        (category) =>
          (category.key ?? normalizedCategory(category.name)) ===
          REVENUE_CATEGORY_KEY,
      )
      .map((category) => category.id);
    const legacyRevenueNames = legacyCategories
      .map((row) => row.category)
      .filter((name) => normalizedCategory(name) === REVENUE_CATEGORY_KEY);
    const revenueSelectors: Prisma.TransactionWhereInput[] = [];
    if (revenueCategoryIds.length) {
      revenueSelectors.push({ categoryId: { in: revenueCategoryIds } });
    }
    if (legacyRevenueNames.length) {
      revenueSelectors.push({
        categoryId: null,
        category: { in: legacyRevenueNames },
      });
    }
    const revenueWhere: Prisma.TransactionWhereInput = {
      workspaceId,
      deletedAt: null,
      OR: revenueSelectors,
      telegramAdSalePayment: null,
    };
    const [
      revenueByChannel,
      revenueBeforePeriod,
      expenseTotals,
      expensesBeforePeriod,
    ] = await Promise.all([
      access.finance
        ? this.prisma.transaction.groupBy({
            by: ['telegramChannelId'],
            where: revenueWhere,
            _sum: { amountInPrimaryCurrency: true },
          })
        : Promise.resolve([]),
      access.finance
        ? this.prisma.transaction.aggregate({
            where: { ...revenueWhere, date: { lt: period.gte } },
            _sum: { amountInPrimaryCurrency: true },
          })
        : Promise.resolve({ _sum: { amountInPrimaryCurrency: null } }),
      access.finance
        ? this.prisma.transaction.aggregate({
            where: {
              workspaceId,
              deletedAt: null,
              type: TransactionType.expense,
              telegramAdSalePaymentReversal: null,
            },
            _sum: { amountInPrimaryCurrency: true },
          })
        : Promise.resolve({ _sum: { amountInPrimaryCurrency: null } }),
      access.finance
        ? this.prisma.transaction.aggregate({
            where: {
              workspaceId,
              deletedAt: null,
              type: TransactionType.expense,
              telegramAdSalePaymentReversal: null,
              date: { lt: period.gte },
            },
            _sum: { amountInPrimaryCurrency: true },
          })
        : Promise.resolve({ _sum: { amountInPrimaryCurrency: null } }),
    ]);

    const campaignStatusCounts = Object.fromEntries(
      campaignStatuses.map((row) => [row.status, row._count._all]),
    );
    const hypothesisStatusCounts = Object.fromEntries(
      hypothesisStatuses.map((row) => [row.status, row._count._all]),
    );
    const incomeByAccount = new Map<string, number>();
    const expenseByAccount = new Map<string, number>();
    for (const row of transactionBalances) {
      const target =
        row.type === TransactionType.income
          ? incomeByAccount
          : expenseByAccount;
      target.set(row.accountId, dec(row._sum.amount));
    }
    const outgoingByAccount = new Map(
      outgoingTransfers.map((row) => [
        row.fromAccountId,
        dec(row._sum.fromAmount),
      ]),
    );
    const incomingByAccount = new Map(
      incomingTransfers.map((row) => [row.toAccountId, dec(row._sum.toAmount)]),
    );
    const accountRows = accounts.map((account) => ({
      account,
      balance:
        dec(account.initialBalance) +
        (incomeByAccount.get(account.id) ?? 0) -
        (expenseByAccount.get(account.id) ?? 0) -
        (outgoingByAccount.get(account.id) ?? 0) +
        (incomingByAccount.get(account.id) ?? 0),
    }));
    const manualRevenue = [...revenueByChannel].reduce(
      (sum, row) => sum + dec(row._sum.amountInPrimaryCurrency),
      0,
    );
    // Current primary currency may differ from the historical target of a
    // saved rate. As with period reporting, value linked receipts at paidAt;
    // never write the new display valuation back to the ledger.
    const revenueByChannelMap = new Map<string, number>(
      [...revenueByChannel]
        .filter((row) => row.telegramChannelId)
        .map((row) => [
          row.telegramChannelId!,
          dec(row._sum.amountInPrimaryCurrency),
        ]),
    );
    const today = dashboardDateForCalendar(new Date(), workspace.timezone);
    const endOfToday = new Date(today);
    endOfToday.setUTCHours(23, 59, 59, 999);
    const through = dashboardRecognitionRange(
      today,
      endOfToday,
      workspace.timezone,
    ).lte;
    const linked = access.finance
      ? await loadDashboardLinkedRevenue({
          prisma: this.prisma,
          conversion: this.conversion,
          workspaceId,
          primaryCurrency: workspace.primaryCurrency,
          from: period.gte,
          through,
          periodReceiptIds: new Set(
            [...periodTransactions]
              .filter((row) => row.telegramAdSalePayment)
              .map((row) => row.id),
          ),
          byChannel: revenueByChannelMap,
          includeLinkedChannelAttribution: access.sales !== false,
        })
      : { total: 0, beforePeriod: 0, valuations: new Map<string, number>() };
    const totalExpenses = dec(expenseTotals._sum.amountInPrimaryCurrency);

    return {
      workspace,
      period,
      periodTransactions: [...periodTransactions],
      linkedReceiptValuations: linked.valuations,
      periodCampaigns: await periodCampaigns,
      channels: [...channels],
      members,
      accountRows,
      campaignStatusCounts,
      campaignsCount: campaignStatuses.reduce(
        (sum, row) => sum + row._count._all,
        0,
      ),
      hypothesisStatusCounts,
      totalInvestedPrimary: totalInvestments.reduce(
        (sum, row) =>
          sum +
          dec(row._sum.amountInPrimaryCurrency) *
            (row.movementType === 'WITHDRAWAL' ? -1 : 1),
        0,
      ),
      operatingProfitAllTime: manualRevenue + linked.total - totalExpenses,
      cumulativeBeforePeriod:
        dec(revenueBeforePeriod._sum.amountInPrimaryCurrency) +
        linked.beforePeriod -
        dec(expensesBeforePeriod._sum.amountInPrimaryCurrency) -
        investmentsBeforePeriod.reduce(
          (sum, row) =>
            sum +
            dec(row._sum.amountInPrimaryCurrency) *
              (row.movementType === 'WITHDRAWAL' ? -1 : 1),
          0,
        ),
      revenueByChannel: revenueByChannelMap,
      periodInvestments,
    };
  }
}
