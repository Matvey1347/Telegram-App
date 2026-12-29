import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  DashboardComparison,
  DashboardComparisonMetrics,
  DashboardComparisonPeriod,
} from '@telegram-system/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { CurrencyConversionService } from '../../../common/currency-conversion.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { readChannelRequestPrices } from './dashboard-comparison-campaign-price';
import { TelegramChannelTrafficAttributionService } from '../../telegram/telegram-channels/telegram-channel-traffic-attribution.service';
import {
  buildChannelSourceHealth,
  channelSourceEvidenceSelect,
} from '../../telegram/telegram-channels/channel-source-health';
import { readBotRequestConversion } from './dashboard-bot-request-conversion';
import { DashboardInsightsReadService } from './dashboard-insights-read.service';
import {
  dashboardReadAccess,
  canReadChannelBreakEven,
  type DashboardReadAccess,
} from './dashboard-surface';
import {
  comparisonDate,
  comparisonInstantRange,
  comparisonRanges,
  completedComparisonEnd,
  requestedComparisonRange,
  type ComparisonRange,
} from './dashboard-comparison-period';
import { readChannelEstimates } from './dashboard-comparison-estimate';
import {
  readAudienceMovement,
  readReachObservations,
  type ReachObservation,
} from './dashboard-comparison-observations';
import { readComparisonSales } from './dashboard-comparison-sales';
import { readPostcardEvidence } from './dashboard-postcard-evidence';
import { theoryPeriodReport } from './dashboard-theory-period';
import { readPostcardResult } from './dashboard-postcard-result-read';
import { isDashboardAdvertisingRevenueTransaction } from './dashboard-financial-metrics';
import { valueDashboardTransactions } from './dashboard-transaction-valuation';
import { buildChannelBreakEven } from './dashboard-channel-break-even';
import { adSaleRecognitionReceiptSelect } from '../../telegram/telegram-ad-sales/domain/ad-sale-revenue-recognition';
import {
  dashboardRecognitionPeriodWhere,
  dashboardRecognitionRows,
  dashboardWallClock,
} from './dashboard-ad-sale-recognition';

type Channel = {
  id: string;
  title: string;
  photoUrl: string | null;
  channelStatsSyncEnabled?: boolean;
  channelStatsHealth?: ReturnType<
    typeof buildChannelSourceHealth
  >['syncIncludeChannelStats'];
  ratingInputs?: {
    cpm: number | null;
    targetCpa: number | null;
    subscribers: number | null;
  };
};
const measuredSum = (values: (number | null)[]) => {
  const measured = values.filter((value) => value != null);
  return {
    value: measured.length
      ? measured.reduce((sum, value) => sum + value, 0)
      : null,
    coverage: { measured: measured.length, total: values.length },
  };
};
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
    input: {
      dateFrom?: string;
      dateTo?: string;
      displayCurrency?: string;
      includeSales?: string;
    },
  ): Promise<DashboardComparison> {
    const context = await this.authorization.require(userId, 'dashboard.view');
    const workspaceId = context.workspaceId;
    const access = dashboardReadAccess(
      context.featureIds,
      context.permissionKeys,
      context.isOwner,
    );
    const now = new Date();
    const [workspace, channelRows] = await Promise.all([
      this.prisma.workspace.findUniqueOrThrow({
        where: { id: workspaceId },
        select: {
          primaryCurrency: true,
          timezone: true,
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
              archivedAt: null,
              adminLinks: { some: { workspaceId } },
            },
            select: {
              id: true,
              title: true,
              photoUrl: true,
              currentSubscribersCount: true,
              syncIncludeChannelStats: true,
              autoSyncEnabled: true,
              ...channelSourceEvidenceSelect(workspaceId),
              ...(canReadChannelBreakEven(access)
                ? {
                    adBaseCpm: true,
                    adBaseCurrency: true,
                    targetCpa: true,
                    kpiCurrency: true,
                  }
                : {}),
            },
            orderBy: { title: 'asc' },
          })
        : Promise.resolve([]),
    ]);
    const timezone = workspace.timezone ?? 'UTC';
    const calendarNow = dashboardWallClock(now, timezone);
    const ranges = comparisonRanges(input, calendarNow);
    const currency = workspace.primaryCurrency;
    let preparedRates:
      | ReturnType<CurrencyConversionService['prepareRateSource']>
      | undefined;
    const rates = () =>
      (preparedRates ??= this.conversion.prepareRateSource(
        workspaceId,
        undefined,
        {
          refreshMissing: false,
        },
      ));
    const channels: Channel[] = await Promise.all(
      channelRows.map(async (row) => {
        const financial = row as typeof row & {
          adBaseCpm?: Prisma.Decimal | null;
          adBaseCurrency?: string;
          targetCpa?: Prisma.Decimal | null;
          kpiCurrency?: string;
        };
        const value = async (
          amount: Prisma.Decimal | null | undefined,
          source: string | undefined,
        ) => {
          if (amount == null || !source) return null;
          return source === currency
            ? Number(amount)
            : (await rates()).convertCurrency(Number(amount), source, currency);
        };
        return {
          id: row.id,
          title: row.title,
          photoUrl: row.photoUrl,
          channelStatsSyncEnabled: row.syncIncludeChannelStats,
          channelStatsHealth:
            buildChannelSourceHealth(row).syncIncludeChannelStats,
          ratingInputs: {
            cpm: await value(financial.adBaseCpm, financial.adBaseCurrency),
            targetCpa: await value(financial.targetCpa, financial.kpiCurrency),
            subscribers: row.currentSubscribersCount ?? null,
          },
        };
      }),
    );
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
              await rates()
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
          timezone,
          price,
          access,
          now,
          input.includeSales !== 'false',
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
          requestedComparisonRange(input, calendarNow),
          now,
          timezone,
          new Map(
            periods[0].channels.map(({ id, metrics }) => [
              id,
              metrics.unsubscribed == null
                ? null
                : Math.abs(metrics.unsubscribed),
            ]),
          ),
        )
      : {
          selected: {
            from: comparisonDate(ranges[0].from),
            to: comparisonDate(ranges[0].to),
            channels: [],
          },
        };
    const result = { currency, periods, postcardTheory };
    const target = input.displayCurrency;
    if (!target || target === currency || !access.finance) return result;
    const rate = await (await rates()).getRate(currency, target);
    if (rate === null) return { ...result, rateUnavailable: true };
    const convert = (amount: number | null) =>
      amount === null ? null : new Prisma.Decimal(amount).mul(rate).toNumber();
    const valueMetrics = (metrics: DashboardComparisonMetrics) => ({
      ...metrics,
      earned: convert(metrics.earned),
      requestPrice: convert(metrics.requestPrice),
      breakEvenInvestment: convert(metrics.breakEvenInvestment),
    });
    return {
      ...result,
      currency: target,
      accountingCurrency: currency,
      periods: periods.map((period) => ({
        ...period,
        overall: valueMetrics(period.overall),
        channels: period.channels.map((channel) => ({
          ...channel,
          metrics: valueMetrics(channel.metrics),
          actualRequestPrice: convert(channel.actualRequestPrice ?? null),
          ratingInputs: channel.ratingInputs && {
            ...channel.ratingInputs,
            cpm: convert(channel.ratingInputs.cpm),
            targetCpa: convert(channel.ratingInputs.targetCpa),
          },
        })),
        sales: period.sales && {
          ...period.sales,
          averageCheck: convert(period.sales.averageCheck),
        },
      })),
    };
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
    const workspace = await this.prisma.workspace.findUniqueOrThrow({
      where: { id: context.workspaceId },
      select: { timezone: true, primaryCurrency: true },
    });
    const timezone = workspace.timezone ?? 'UTC';
    const range = requestedComparisonRange(
      input,
      dashboardWallClock(now, timezone),
    );
    if (!access.traffic)
      return {
        from: comparisonDate(range.from),
        to: comparisonDate(range.to),
        channels: [],
      };
    const channels = await this.prisma.telegramChannel.findMany({
      where: {
        workspaceId: context.workspaceId,
        archivedAt: null,
        adminLinks: { some: { workspaceId: context.workspaceId } },
      },
      select: { id: true, title: true },
      orderBy: { title: 'asc' },
    });
    const movement = await readAudienceMovement(
      this.prisma,
      context.workspaceId,
      channels.map(({ id }) => id),
      range,
      dashboardWallClock(now, timezone),
    );
    const evidence = (
      await readPostcardEvidence(
        this.prisma,
        this.traffic,
        this.insights,
        context.workspaceId,
        channels,
        range,
        now,
        timezone,
        new Map(movement.map(({ channelId, left }) => [channelId, left])),
        true,
      )
    ).selected;
    const postcardChannels = evidence.channels.filter((channel) => channel.isPostcard).map(({ id, title }) => ({ id, title }));
    return {
      ...evidence,
      periodReport: {
        ...await theoryPeriodReport(
        this.prisma,
        this.conversion,
        context.workspaceId,
        workspace.primaryCurrency,
        timezone,
        range,
        now,
        evidence,
        access.finance,
        ),
        ...(postcardChannels.length ? { postcardResult: await readPostcardResult(
          this.prisma, context.workspaceId, postcardChannels, range, now, timezone,
        ) } : {}),
      },
    };
  }

  private async period(
    workspaceId: string,
    channels: Channel[],
    range: ComparisonRange,
    currency: string,
    timezone: string,
    price: number | null,
    access: DashboardReadAccess,
    now: Date,
    includeSales: boolean,
  ): Promise<DashboardComparisonPeriod> {
    const channelIds = channels.map(({ id }) => id);
    const calendarNow = dashboardWallClock(now, timezone);
    const completedEnd = completedComparisonEnd(range, calendarNow);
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
        coverage: {
          unsubscribed: { measured: 0, total: channels.length },
          breakEvenInvestment: { measured: 0, total: channels.length },
        },
        channels: channels.map((channel) => ({ ...channel, metrics: unknown })),
        sales: null,
        botRequestConversion: null,
      };
    }
    const instantRange = comparisonInstantRange(range, timezone, now);
    const [
      financial,
      movement,
      reachRows,
      sales,
      botRequestConversion,
      estimates,
      requestPrices,
    ] = await Promise.all([
      access.finance
        ? this.financial(
            workspaceId,
            channels,
            instantRange,
            currency,
            Boolean(access.sales),
          )
        : null,
      readAudienceMovement(
        this.prisma,
        workspaceId,
        channelIds,
        range,
        calendarNow,
      ),
      readReachObservations(
        this.prisma,
        workspaceId,
        channelIds,
        instantRange,
        // Mature observations belong to the publication cohort, even
        // when their age point occurs after that cohort's period end.
        now,
      ),
      access.sales && includeSales
        ? readComparisonSales(
            this.prisma,
            workspaceId,
            instantRange,
            currency,
            this.conversion,
            access.finance,
          )
        : null,
      access.traffic
        ? readBotRequestConversion(this.prisma, {
            workspaceId,
            range,
            timezone,
            now,
          })
        : null,
      completedEnd >= range.from
        ? readChannelEstimates(
            this.prisma,
            workspaceId,
            channelIds,
            { from: range.from, to: completedEnd },
            instantRange,
            now,
          )
        : new Map(),
      access.advertising && canReadChannelBreakEven(access)
        ? readChannelRequestPrices(this.prisma, workspaceId, channelIds, {
            from: instantRange.from,
            to: instantRange.to,
          })
        : new Map<string, number | null>(),
    ]);
    const rows = channels.map((channel) => {
      const {
        id,
        title,
        photoUrl,
        ratingInputs,
        channelStatsSyncEnabled,
        channelStatsHealth,
      } = channel;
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
        channelStatsSyncEnabled,
        channelStatsHealth,
        ratingInputs,
        avatarPresentation: photoUrl
          ? { type: 'image' as const, id, url: photoUrl, name: title }
          : null,
        metrics,
        estimate: estimates.get(id),
        actualRequestPrice: requestPrices.get(id) ?? null,
      };
    });
    const losses = measuredSum(rows.map(({ metrics }) => metrics.unsubscribed));
    const replenishment = measuredSum(
      rows.map(({ metrics }) => metrics.breakEvenInvestment),
    );
    return {
      from: comparisonDate(range.from),
      to: comparisonDate(range.to),
      partial: range.partial ?? false,
      completedThrough:
        completedEnd >= range.from ? comparisonDate(completedEnd) : null,
      channels: rows,
      coverage: {
        unsubscribed: losses.coverage,
        breakEvenInvestment: replenishment.coverage,
      },
      overall: {
        earned: financial?.total ?? null,
        unsubscribed: losses.value,
        reach24: reach(reachRows, 24),
        reach48: reach(reachRows, 48),
        reach72: reach(reachRows, 72),
        requestPrice: price,
        breakEvenInvestment: replenishment.value,
      },
      sales,
      botRequestConversion,
    };
  }

  private async financial(
    workspaceId: string,
    channels: Channel[],
    range: ComparisonRange,
    currency: string,
    readSales: boolean,
  ) {
    const period = { gte: range.from, lte: range.to };
    const transactions = await this.prisma.transaction.findMany({
      where: {
        ...dashboardRecognitionPeriodWhere(workspaceId, period),
        type: 'income',
      },
      select: {
        ...adSaleRecognitionReceiptSelect,
        category: true,
        categoryRef: { select: { key: true, name: true } },
        telegramChannelId: true,
      },
    });
    const valued = await valueDashboardTransactions({
      transactions: transactions
        .filter((item) =>
          isDashboardAdvertisingRevenueTransaction(item, workspaceId),
        )
        .map((row) => ({
          ...row,
          storedAmountInPrimaryCurrency: row.amountInPrimaryCurrency,
        })),
      primaryCurrency: currency,
      workspaceId,
      conversionService: this.conversion,
    });
    const { income: recognized } = dashboardRecognitionRows(
      valued,
      workspaceId,
      period,
      readSales,
    );
    const revenue = recognized.filter((item) =>
      isDashboardAdvertisingRevenueTransaction(item, workspaceId),
    );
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
