import { Injectable } from '@nestjs/common';
import type {
  DashboardComparison,
  DashboardComparisonMetrics,
  DashboardComparisonPeriod,
} from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { TelegramChannelTrafficAttributionService } from '../../telegram/telegram-channels/telegram-channel-traffic-attribution.service';
import { DashboardInsightsReadService } from './dashboard-insights-read.service';
import {
  dashboardReadAccess,
  canReadChannelBreakEven,
  type DashboardReadAccess,
} from './dashboard-surface';
import {
  comparisonDate,
  comparisonRanges,
  completedComparisonEnd,
  requestedComparisonRange,
  type ComparisonRange,
} from './dashboard-comparison-period';
import {
  readAudienceMovement,
  readReachObservations,
  type ReachObservation,
} from './dashboard-comparison-observations';
import { readComparisonSales } from './dashboard-comparison-sales';
import { readPostcardEvidence } from './dashboard-postcard-evidence';
import { isDashboardAdvertisingRevenueTransaction } from './dashboard-financial-metrics';
import { valueDashboardTransactions } from './dashboard-transaction-valuation';
import { buildChannelBreakEven } from './dashboard-channel-break-even';

type Channel = { id: string; title: string; photoUrl: string | null };
const sumKnown = (values: (number | null)[]) =>
  values.length && values.every((value) => value != null)
    ? values.reduce((a, b) => a + b, 0)
    : null;
const reach = (rows: ReachObservation[], hours: number) => {
  const samples = rows.filter((row) => row.hours === hours);
  const count = samples.reduce((sum, row) => sum + row.count, 0);
  return count ? samples.reduce((sum, row) => sum + row.sum, 0) / count : null;
};

@Injectable()
export class DashboardComparisonService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly conversion: CurrencyConversionService,
    private readonly traffic: TelegramChannelTrafficAttributionService,
    private readonly insights: DashboardInsightsReadService,
  ) {}

  async comparison(
    userId: string,
    input: { dateFrom?: string; dateTo?: string },
  ): Promise<DashboardComparison> {
    const context = await this.authorization.require(userId, 'dashboard.view');
    const workspaceId = context.workspaceId;
    const access = dashboardReadAccess(
      context.featureIds,
      context.permissionKeys,
      context.isOwner,
    );
    const now = new Date();
    const ranges = comparisonRanges(input, now);
    const [workspace, channels] = await Promise.all([
      this.prisma.workspace.findUniqueOrThrow({
        where: { id: workspaceId },
        select: {
          primaryCurrency: true,
          ...(canReadChannelBreakEven(access)
            ? {
                dashboardRequestPrice: true,
                dashboardRequestPriceCurrency: true,
              }
            : {}),
        },
      }),
      access.channels
        ? this.prisma.telegramChannel.findMany({
            where: {
              workspaceId,
              isTest: false,
              archivedAt: null,
              adminLinks: { some: { workspaceId } },
            },
            select: { id: true, title: true, photoUrl: true },
            orderBy: { title: 'asc' },
          })
        : Promise.resolve([]),
    ]);
    const currency = workspace.primaryCurrency;
    let price: number | null = null;
    if (
      canReadChannelBreakEven(access) &&
      workspace.dashboardRequestPrice != null &&
      workspace.dashboardRequestPriceCurrency
    ) {
      const amount = Number(workspace.dashboardRequestPrice);
      price =
        workspace.dashboardRequestPriceCurrency === currency
          ? amount
          : await (
              await this.conversion.prepareRateSource(workspaceId)
            ).convertCurrency(
              amount,
              workspace.dashboardRequestPriceCurrency,
              currency,
            );
    }
    const periods: DashboardComparisonPeriod[] = [];
    for (const range of ranges) {
      periods.push(
        await this.period(
          workspaceId,
          channels,
          range,
          currency,
          price,
          access,
          now,
        ),
      );
    }
    const postcardTheory = access.traffic
      ? await readPostcardEvidence(
          this.prisma,
          this.traffic,
          this.insights,
          workspaceId,
          channels,
          requestedComparisonRange(input, now),
          now,
        )
      : {
          selected: {
            from: comparisonDate(ranges[0].from),
            to: comparisonDate(ranges[0].to),
            channels: [],
          },
          months: [],
        };
    return { currency, periods, postcardTheory };
  }

  async theoryEvidence(
    userId: string,
    input: { dateFrom?: string; dateTo?: string },
  ) {
    const context = await this.authorization.require(userId, 'dashboard.view');
    const access = dashboardReadAccess(
      context.featureIds,
      context.permissionKeys,
      context.isOwner,
    );
    const now = new Date();
    const range = requestedComparisonRange(input, now);
    if (!access.traffic)
      return {
        from: comparisonDate(range.from),
        to: comparisonDate(range.to),
        channels: [],
      };
    const channels = await this.prisma.telegramChannel.findMany({
      where: {
        workspaceId: context.workspaceId,
        isTest: false,
        archivedAt: null,
        adminLinks: { some: { workspaceId: context.workspaceId } },
      },
      select: { id: true, title: true },
      orderBy: { title: 'asc' },
    });
    return (
      await readPostcardEvidence(
        this.prisma,
        this.traffic,
        this.insights,
        context.workspaceId,
        channels,
        range,
        now,
        false,
      )
    ).selected;
  }

  private async period(
    workspaceId: string,
    channels: Channel[],
    range: ComparisonRange,
    currency: string,
    price: number | null,
    access: DashboardReadAccess,
    now: Date,
  ): Promise<DashboardComparisonPeriod> {
    const channelIds = channels.map(({ id }) => id);
    const completedEnd = completedComparisonEnd(range, now);
    if (range.to < range.from) {
      const unknown: DashboardComparisonMetrics = {
        earned: null,
        unsubscribed: null,
        reach24: null,
        reach48: null,
        reach72: null,
        requestPrice: price,
        breakEvenInvestment: null,
      };
      return {
        from: comparisonDate(range.from),
        to: comparisonDate(range.from),
        partial: true,
        completedThrough: null,
        overall: unknown,
        channels: channels.map((channel) => ({ ...channel, metrics: unknown })),
        sales: null,
      };
    }
    const [financial, movement, reachRows, sales] = await Promise.all([
      access.finance
        ? this.financial(
            workspaceId,
            channels,
            range,
            currency,
            Boolean(access.sales),
          )
        : null,
      readAudienceMovement(this.prisma, workspaceId, channelIds, range, now),
      readReachObservations(
        this.prisma,
        workspaceId,
        channelIds,
        range,
        range.partial ? range.to : now,
      ),
      access.sales
        ? readComparisonSales(
            this.prisma,
            workspaceId,
            range,
            currency,
            this.conversion,
            access.finance,
          )
        : null,
    ]);
    const rows = channels.map(({ id, title, photoUrl }) => {
      const followers = movement.find((row) => row.channelId === id);
      const samples = reachRows.filter((row) => row.channelId === id);
      const loss =
        followers?.left == null ? null : -Math.max(followers.left, 0);
      const replacement =
        followers?.left != null && followers.joined != null && price != null
          ? Math.max(0, followers.left - followers.joined) * price
          : null;
      const metrics: DashboardComparisonMetrics = {
        earned: financial ? (financial.byChannel.get(id) ?? 0) : null,
        unsubscribed: loss,
        reach24: reach(samples, 24),
        reach48: reach(samples, 48),
        reach72: reach(samples, 72),
        requestPrice: price,
        breakEvenInvestment: replacement,
      };
      return {
        id,
        title,
        photoUrl,
        avatarPresentation: photoUrl
          ? { type: 'image' as const, id, url: photoUrl, name: title }
          : null,
        metrics,
      };
    });
    return {
      from: comparisonDate(range.from),
      to: comparisonDate(range.to),
      partial: range.partial ?? false,
      completedThrough:
        completedEnd >= range.from ? comparisonDate(completedEnd) : null,
      channels: rows,
      overall: {
        earned: financial?.total ?? null,
        unsubscribed: sumKnown(rows.map(({ metrics }) => metrics.unsubscribed)),
        reach24: reach(reachRows, 24),
        reach48: reach(reachRows, 48),
        reach72: reach(reachRows, 72),
        requestPrice: price,
        breakEvenInvestment: sumKnown(
          rows.map(({ metrics }) => metrics.breakEvenInvestment),
        ),
      },
      sales,
    };
  }

  private async financial(
    workspaceId: string,
    channels: Channel[],
    range: ComparisonRange,
    currency: string,
    readSales: boolean,
  ) {
    const transactions = await this.prisma.transaction.findMany({
      where: {
        workspaceId,
        deletedAt: null,
        type: 'income',
        date: { gte: range.from, lte: range.to },
      },
      select: {
        id: true,
        type: true,
        date: true,
        amount: true,
        currency: true,
        amountInPrimaryCurrency: true,
        category: true,
        categoryRef: { select: { key: true, name: true } },
        telegramChannelId: true,
        telegramAdSalePayment: {
          select: {
            id: true,
            status: true,
            workspaceId: true,
            allocations: {
              where: {
                workspaceId,
                placement: { workspaceId },
                ...(readSales ? {} : { id: { in: [] } }),
              },
              select: {
                amount: true,
                placement: { select: { telegramChannelId: true } },
              },
            },
          },
        },
      },
    });
    const revenue = await valueDashboardTransactions({
      transactions: transactions.filter((item) =>
        isDashboardAdvertisingRevenueTransaction(item, workspaceId),
      ),
      primaryCurrency: currency,
      workspaceId,
      conversionService: this.conversion,
    });
    const byChannel = new Map(
      buildChannelBreakEven({
        workspaceId,
        channels,
        revenue,
        trafficLinks: [],
        subscriberChanges: [],
      }).map(({ id, adRevenue }) => [id, adRevenue]),
    );
    return {
      total: revenue.reduce(
        (sum, item) => sum + Number(item.amountInPrimaryCurrency),
        0,
      ),
      byChannel,
    };
  }
}
