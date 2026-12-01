import type { DashboardRequestPrice } from '@telegram-system/shared';
import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { Prisma, TransactionType } from '@prisma/client';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { canReadChannelBreakEven, type DashboardReadAccess } from './dashboard-surface';

const dec = (value: unknown) => Number(value ?? 0);
const REVENUE_CATEGORY_KEY = 'channel_advertising_revenue';

function normalizedCategory(value: string | null | undefined) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_');
}

function campaignPeriodWhere(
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
  constructor(private readonly prisma: PrismaService) {}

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
    const period = { gte: from, lte: to };
    const [
      workspace,
      accounts,
      periodTransactions,
      periodCampaigns,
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
        ? this.prisma.workspace.findUniqueOrThrow({
            where: { id: workspaceId },
            select: {
              primaryCurrency: true,
              secondaryCurrency: true,
              ...(canReadChannelBreakEven(access)
                ? { dashboardRequestPrice: true, dashboardRequestPriceCurrency: true }
                : {}),
            },
          })
        : Promise.resolve({ primaryCurrency: '', secondaryCurrency: '', dashboardRequestPrice: null, dashboardRequestPriceCurrency: null }),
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
            where: { workspaceId, deletedAt: null, date: period },
            select: {
              id: true,
              date: true,
              type: true,
              amount: true,
              currency: true,
              amountInPrimaryCurrency: true,
              description: true,
              telegramChannelId: true,
              telegramAdSalePayment: {
                select: {
                  id: true,
                  workspaceId: true,
                  status: true,
                  allocations: canReadChannelBreakEven(access)
                    ? {
                        where: { workspaceId, placement: { workspaceId } },
                        select: {
                          amount: true,
                          placement: { select: { telegramChannelId: true } },
                        },
                      }
                    : false,
                },
              },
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
        : Promise.resolve([] as any[]),
      access.advertising
        ? this.prisma.adCampaign.findMany({
            where: campaignPeriodWhere(workspaceId, from, to),
            include: {
              inviteLinks: {
                select: { joinedCount: true, requestedCount: true },
              },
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
          })
        : Promise.resolve([] as any[]),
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
              isTest: true,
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
                where: { collectedAt: { lte: to } },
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
        : Promise.resolve([] as any[]),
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
            where: { workspaceId, date: { lt: from } },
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
        : Promise.resolve([] as any[]),
      access.finance
        ? this.prisma.transaction.aggregate({
            where: { ...revenueWhere, date: { lt: from } },
            _sum: { amountInPrimaryCurrency: true },
          })
        : Promise.resolve({ _sum: { amountInPrimaryCurrency: null } }),
      access.finance
        ? this.prisma.transaction.aggregate({
            where: {
              workspaceId,
              deletedAt: null,
              type: TransactionType.expense,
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
              date: { lt: from },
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
    const allTimeRevenue = revenueByChannel.reduce(
      (sum, row) => sum + dec(row._sum.amountInPrimaryCurrency),
      0,
    );
    const totalExpenses = dec(expenseTotals._sum.amountInPrimaryCurrency);

    return {
      workspace,
      periodTransactions,
      periodCampaigns,
      channels,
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
      operatingProfitAllTime: allTimeRevenue - totalExpenses,
      cumulativeBeforePeriod:
        dec(revenueBeforePeriod._sum.amountInPrimaryCurrency) -
        dec(expensesBeforePeriod._sum.amountInPrimaryCurrency) -
        investmentsBeforePeriod.reduce(
          (sum, row) =>
            sum +
            dec(row._sum.amountInPrimaryCurrency) *
              (row.movementType === 'WITHDRAWAL' ? -1 : 1),
          0,
        ),
      revenueByChannel: new Map(
        revenueByChannel
          .filter((row) => row.telegramChannelId)
          .map((row) => [
            row.telegramChannelId!,
            dec(row._sum.amountInPrimaryCurrency),
          ]),
      ),
      periodInvestments,
    };
  }

  async loadSelectedInviteLinks(workspaceId: string, ids: string[]) {
    if (!ids.length) return [];
    return this.prisma.telegramInviteLink.findMany({
      where: { workspaceId, id: { in: ids } },
      select: { id: true, joinedCount: true, requestedCount: true },
    });
  }
}
