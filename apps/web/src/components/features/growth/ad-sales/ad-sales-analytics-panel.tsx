"use client";

import { useMemo } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Info } from "lucide-react";
import { TELEGRAM_AD_ANALYTICS_MAX_SELECTED_CHANNELS } from "@telegram-system/shared";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  CartesianGrid,
  Tooltip,
  XAxis,
  YAxis,
  LineChart,
  Line,
} from "recharts";
import {
  Card,
  EmptyState,
  ErrorState,
  Skeleton,
  Tooltip as UiTooltip,
} from "@/components/ui/primitives";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { CurrencyAmount } from "@/components/ui/currency-amount";
import type { CurrencySettings, ExchangeRate } from "@/lib/api";
import { telegramAdSalesApi } from "@/lib/api";
import { MetricPreviewLabel } from "@/lib/metric-preview-icons";
import { telegramAdSalesKeys } from "@/lib/features/growth/telegram-ad-sales-query";
import { useUiText } from "@/i18n/ui-text";

type Props = {
  selectedChannelIds: string[];
  selectedNetworkId?: string | null;
  settings?: CurrencySettings;
  rates?: ExchangeRate[];
};

const analyticsPanelClass =
  "rounded-[22px] border border-slate-800/80 bg-[#070c16] shadow-[inset_0_1px_0_rgba(96,165,250,0.06)]";
const analyticsTileClass =
  "rounded-[14px] border border-slate-800/80 bg-[#0b1220] p-2.5 shadow-[inset_0_1px_0_rgba(96,165,250,0.05)]";
const analyticsCacheOptions = {
  staleTime: 2 * 60 * 1000,
  gcTime: 15 * 60 * 1000,
  placeholderData: keepPreviousData,
  refetchOnWindowFocus: false,
} as const;

const analyticsMetricTips: Record<string, string> = {
  "Paid revenue":
    "Active payment allocations for placements in the selected period, summed across the selected channels.",
  Outstanding:
    "Agreed placement revenue minus active payment allocations, summed across the selected channels.",
  "Upcoming placements":
    "Placements in the selected period with scheduledAt later than now. This is a total count, not a per-channel average.",
  Leads:
    "Leads brought by leads deals in the selected period. Leads deals are counted here, not as advertising placements.",
  "Ad placements":
    "Placements of ordinary advertising deals in the selected period. Leads deals are not included.",
  "Fill rate":
    "Booked eligible slots divided by eligible slots across all selected channels. This is a combined rate, not an average of channel rates.",
  "Average CPM":
    "Agreed revenue divided by final actual views, multiplied by 1,000. Channels with no sales/views do not add a separate averaged value.",
  "Underpricing loss":
    "Sum of minimum price minus agreed price when a placement was sold below its minimum price.",
};

export function AdSalesAnalyticsPanel({
  selectedChannelIds,
  selectedNetworkId,
  settings,
  rates,
}: Props) {
  const tx = useUiText();
  const scopedParams = useMemo(
    () => ({
      allTime: true,
      ...(selectedChannelIds.length
        ? { channelIds: selectedChannelIds.join(",") }
        : {}),
      ...(!selectedChannelIds.length && selectedNetworkId
        ? { networkId: selectedNetworkId }
        : {}),
    }),
    [selectedChannelIds, selectedNetworkId],
  );
  const overviewQuery = useQuery({
    queryKey: telegramAdSalesKeys.analyticsOverview(scopedParams),
    queryFn: () => telegramAdSalesApi.analyticsOverview(scopedParams),
    enabled:
      selectedChannelIds.length <= TELEGRAM_AD_ANALYTICS_MAX_SELECTED_CHANNELS,
    ...analyticsCacheOptions,
  });

  if (selectedChannelIds.length > TELEGRAM_AD_ANALYTICS_MAX_SELECTED_CHANNELS) {
    return (
      <ErrorState
        text={tx("Analytics supports up to {count} channels. Open Inventory and reduce the selection.", { count: TELEGRAM_AD_ANALYTICS_MAX_SELECTED_CHANNELS })}
      />
    );
  }

  const summary = overviewQuery.data?.summary;
  const primaryCurrency = settings?.primaryCurrency ?? "USD";
  const revenueCurrency = summary?.currency ?? primaryCurrency;
  const moneyPreview = (value: string | number | null | undefined) => (
    <CurrencyAmount
      amount={value}
      currency={revenueCurrency}
      fallbackCurrency={primaryCurrency}
      rates={rates}
      className="text-lg font-semibold leading-tight text-white"
    />
  );
  const tableMoney = (
    value: string | number | null | undefined,
    currency?: string | null,
  ) => (
    <CurrencyAmount
      amount={value}
      currency={currency ?? primaryCurrency}
      fallbackCurrency={primaryCurrency}
      rates={rates}
      className="font-medium text-white"
    />
  );
  const tableMoneyCompact = (
    value: string | number | null | undefined,
    currency?: string | null,
  ) => (Number(value ?? 0) === 0 ? <ZeroMoney /> : tableMoney(value, currency));
  const revenueSeries =
    overviewQuery.data?.revenueSeries.points.map((point) => ({
      date: point.date.slice(5),
      agreed: Number(point.agreedRevenue || 0),
      paid: Number(point.paidRevenue || 0),
      outstanding: Number(point.outstandingRevenue || 0),
    })) ?? [];
  const inventorySeries =
    overviewQuery.data?.inventory.points.map((point) => ({
      date: point.date.slice(5),
      bookingFillRate: point.bookingFillRate,
      publishedFillRate: point.publishedFillRate,
    })) ?? [];
  const channelRows = overviewQuery.data?.channels ?? [];
  const alerts = overviewQuery.data?.alerts.items ?? [];
  const loadingValue = <MetricValueSkeleton />;
  const showInventoryPanel =
    overviewQuery.isLoading ||
    Boolean(overviewQuery.error) ||
    inventorySeries.length > 0;
  const showAlertsPanel =
    overviewQuery.isLoading ||
    Boolean(overviewQuery.error) ||
    alerts.length > 0;

  return (
    <div className="space-y-5">
      {overviewQuery.error ? (
        <ErrorState text={tx("Could not load ad-sales analytics.")} />
      ) : null}
      <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-4">
        <AnalyticsKpi
          label={tx("Paid revenue")}
          tip={tx(analyticsMetricTips["Paid revenue"])}
          value={summary ? moneyPreview(summary.paidRevenue) : loadingValue}
        />
        <AnalyticsKpi
          label={tx("Outstanding")}
          tip={tx(analyticsMetricTips.Outstanding)}
          value={
            summary ? moneyPreview(summary.accountsReceivable) : loadingValue
          }
        />
        <AnalyticsKpi
          label={tx("Upcoming placements")}
          tip={tx(analyticsMetricTips["Upcoming placements"])}
          value={
            summary ? (
              <MetricNumberValue value={summary.upcomingPlacements} />
            ) : (
              loadingValue
            )
          }
        />
        <AnalyticsKpi
          label={tx("Leads")}
          tip={tx(analyticsMetricTips.Leads)}
          value={
            summary ? (
              <MetricNumberValue value={summary.leadsCount ?? "—"} />
            ) : (
              loadingValue
            )
          }
        />
        <AnalyticsKpi
          label={tx("Ad placements")}
          tip={tx(analyticsMetricTips["Ad placements"])}
          value={
            summary ? (
              <MetricNumberValue value={summary.adPlacementsCount ?? "—"} />
            ) : (
              loadingValue
            )
          }
        />
        <AnalyticsKpi
          label={tx("Fill rate")}
          tip={tx(analyticsMetricTips["Fill rate"])}
          value={
            summary ? (
              <MetricNumberValue value={`${summary.slotFillRate}%`} />
            ) : (
              loadingValue
            )
          }
        />
        <AnalyticsKpi
          label={tx("Average CPM")}
          tip={tx(analyticsMetricTips["Average CPM"])}
          value={summary ? moneyPreview(summary.averageCpm) : loadingValue}
        />
        <AnalyticsKpi
          label={tx("Underpricing loss")}
          tip={tx(analyticsMetricTips["Underpricing loss"])}
          value={
            summary ? moneyPreview(summary.underpricingLoss) : loadingValue
          }
        />
      </div>

      <div
        className={`grid gap-5 ${showInventoryPanel ? "xl:grid-cols-2" : ""}`}
      >
        <Card className={analyticsPanelClass}>
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h3 className="font-semibold text-white">{tx("Revenue over time")}</h3>
              <p className="text-sm text-neutral-500">
                {tx("Agreed, paid, and outstanding revenue")}
              </p>
            </div>
          </div>
          {overviewQuery.error ? (
            <RecoverableBlock text={tx("Revenue series is unavailable for this range.")} />
          ) : overviewQuery.isLoading ? (
            <ChartSkeleton />
          ) : revenueSeries.length ? (
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={revenueSeries}>
                  <CartesianGrid stroke="var(--nx-chart-grid, #262626)" />
                  <XAxis dataKey="date" stroke="var(--nx-chart-axis, #737373)" />
                  <YAxis stroke="var(--nx-chart-axis, #737373)" />
                  <Tooltip
                    contentStyle={{ background: "var(--nx-chart-tip, #0b1220)", borderColor: "var(--nx-chart-tip-line, #334155)" }}
                    labelStyle={{ color: "var(--nx-chart-tip-ink, #e2e8f0)" }}
                    formatter={(value) => tableMoney(typeof value === "number" ? value : null, revenueCurrency)}
                  />
                  <Area
                    type="monotone"
                    dataKey="agreed"
                    stroke="var(--nx-chart-blue, #2563eb)"
                    fill="var(--nx-chart-blue-fill, #2563eb33)"
                  />
                  <Area
                    type="monotone"
                    dataKey="paid"
                    stroke="var(--nx-chart-green, #10b981)"
                    fill="var(--nx-chart-green-fill, #10b98133)"
                  />
                  <Area
                    type="monotone"
                    dataKey="outstanding"
                    stroke="var(--nx-chart-orange, #f97316)"
                    fill="var(--nx-chart-orange-fill, #f9731633)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <EmptyState text={tx("No revenue data for the selected range.")} />
          )}
        </Card>

        {showInventoryPanel ? (
          <Card className={analyticsPanelClass}>
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h3 className="font-semibold text-white">
                  {tx("Inventory fill rate")}
                </h3>
                <p className="text-sm text-neutral-500">
                  {tx("Booking vs published utilisation")}
                </p>
              </div>
            </div>
            {overviewQuery.error ? (
              <RecoverableBlock text={tx("Inventory analytics are unavailable for this range.")} />
            ) : overviewQuery.isLoading ? (
              <ChartSkeleton />
            ) : (
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={inventorySeries}>
                    <CartesianGrid stroke="var(--nx-chart-grid, #262626)" />
                    <XAxis dataKey="date" stroke="var(--nx-chart-axis, #737373)" />
                    <YAxis stroke="var(--nx-chart-axis, #737373)" />
                    <Tooltip />
                    <Line
                      type="monotone"
                      dataKey="bookingFillRate"
                      stroke="var(--nx-chart-blue, #2563eb)"
                      strokeWidth={2}
                    />
                    <Line
                      type="monotone"
                      dataKey="publishedFillRate"
                      stroke="var(--nx-chart-green, #10b981)"
                      strokeWidth={2}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
          </Card>
        ) : null}
      </div>

      <div
        className={`grid gap-5 ${showAlertsPanel ? "xl:grid-cols-[1.3fr_1fr]" : ""}`}
      >
        <Card className={analyticsPanelClass}>
          <div className="mb-4">
            <div>
              <h3 className="font-semibold text-white">{tx("Channel performance")}</h3>
              <p className="text-sm text-neutral-500">
                {tx("Backend aggregates by channel")}
              </p>
            </div>
          </div>
          {overviewQuery.error ? (
            <RecoverableBlock text={tx("Some channel analytics could not be loaded.")} />
          ) : null}
          <div className="overflow-hidden rounded-[18px] border border-slate-800/80 bg-[#0b1220]">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#09111e] text-xs uppercase text-neutral-400">
                <tr>
                  <th className="px-3 py-2">{tx("Channel")}</th>
                  <th className="px-3 py-2">{tx("Revenue")}</th>
                  <th className="px-3 py-2">{tx("Paid")}</th>
                  <th className="px-3 py-2">
                    <TableHeaderWithTooltip
                      label={tx("Fill rate")}
                      tip={tx("Sold eligible slots divided by total eligible slots in the selected period.")}
                    />
                  </th>
                  <th className="px-3 py-2">
                    <TableHeaderWithTooltip
                      label={tx("Plan / sold")}
                      tip={tx("Plan uses minimum price only for elapsed placements in the selected period. Sold is the agreed revenue for those same elapsed placements.")}
                    />
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {channelRows.map((row) => (
                  <tr key={row.channelId} className="bg-transparent">
                    <td className="px-3 py-2 text-white">
                      <div className="flex items-center gap-2">
                        <IconAvatar
                          icon={row.iconPresentation}
                          label={row.title}
                          size="xs"
                        />
                        <span>{row.title}</span>
                      </div>
                    </td>
                    <td className="px-3 py-2">
                      {tableMoneyCompact(
                        row.revenue.totalAgreedRevenue,
                        row.revenue.currency,
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {tableMoneyCompact(
                        row.revenue.totalPaidRevenue,
                        row.revenue.currency,
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <FillRateCell
                        sold={row.placements.sold}
                        eligible={row.placements.slotsEligible}
                        percent={row.placements.slotFillRate}
                      />
                    </td>
                    <td className="px-3 py-2">
                      <PlanSoldMoney
                        planned={row.revenue.elapsedMinimumRevenue}
                        sold={row.revenue.elapsedSoldRevenue}
                        currency={row.revenue.currency}
                        renderMoney={tableMoneyCompact}
                      />
                    </td>
                  </tr>
                ))}
                {!channelRows.length ? (
                  <tr>
                    <td colSpan={5} className="px-3 py-6">
                      {overviewQuery.isLoading ? (
                        <ChannelRowsSkeleton />
                      ) : (
                        <EmptyState text={tx("No channel analytics for the selected channels.")} />
                      )}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </Card>

        {showAlertsPanel ? (
          <Card className={analyticsPanelClass}>
            <div className="mb-4">
              <h3 className="font-semibold text-white">{tx("Active alerts")}</h3>
              <p className="text-sm text-neutral-500">
                {tx("Overdue payments, deletions, and unused inventory")}
              </p>
            </div>
            <div className="space-y-3">
              {overviewQuery.error ? (
                <RecoverableBlock text={tx("Alerts are unavailable for this range.")} />
              ) : overviewQuery.isLoading ? (
                <AlertsSkeleton />
              ) : (
                alerts.slice(0, 6).map((alert, index) => (
                  <div
                    key={`${alert.kind}-${alert.placementId ?? alert.channelId ?? index}`}
                    className={analyticsTileClass}
                  >
                    <p className="font-medium text-white">{alert.title}</p>
                    <p className="mt-1 text-sm text-neutral-400">
                      {alert.details}
                    </p>
                  </div>
                ))
              )}
            </div>
          </Card>
        ) : null}
      </div>
    </div>
  );
}

function AnalyticsKpi({
  label,
  tip,
  value,
}: {
  label: string;
  tip: string;
  value: ReactNode;
}) {
  const tx = useUiText();
  return (
    <Card className={analyticsTileClass}>
      <div className="flex items-start justify-between gap-2">
        <MetricPreviewLabel
          label={label}
          className="min-w-0 flex-1 text-xs text-neutral-400 [&>span]:truncate [&>svg]:shrink-0"
        />
        <UiTooltip
          side="bottom"
          align="center"
          content={
            <span className="block max-w-56 text-xs leading-relaxed">
              {tip}
            </span>
          }
          className="relative z-10"
        >
          <button
            type="button"
            className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-slate-700 text-slate-400 transition hover:border-slate-500 hover:text-slate-200"
            aria-label={tx("Explain {label}", { label })}
          >
            <Info size={10} />
          </button>
        </UiTooltip>
      </div>
      <div className="mt-1.5 min-h-10">{value}</div>
    </Card>
  );
}

function TableHeaderWithTooltip({
  label,
  tip,
}: {
  label: string;
  tip: string;
}) {
  const tx = useUiText();
  return (
    <span className="inline-flex items-center gap-1.5">
      <span>{label}</span>
      <UiTooltip
        side="bottom"
        align="center"
        content={
          <span className="block max-w-56 normal-case leading-relaxed">
            {tip}
          </span>
        }
      >
        <button
          type="button"
          className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-slate-700 text-slate-400 transition hover:border-slate-500 hover:text-slate-200"
          aria-label={tx("Explain {label}", { label })}
        >
          <Info size={10} />
        </button>
      </UiTooltip>
    </span>
  );
}

function MetricNumberValue({ value }: { value: ReactNode }) {
  return (
    <div className="text-xl font-semibold leading-tight text-white">
      {value}
    </div>
  );
}

function ZeroMoney() {
  return <span className="font-medium text-white">0</span>;
}

function FillRateCell({
  sold,
  eligible,
  percent,
}: {
  sold: number;
  eligible: number;
  percent: number;
}) {
  const tx = useUiText();
  return (
    <div>
      <div className="font-medium text-white">{percent}%</div>
      <div className="mt-1 text-xs text-neutral-500">
        {sold} / {eligible}{" "}{tx("slots")}
      </div>
    </div>
  );
}

function PlanSoldMoney({
  planned,
  sold,
  currency,
  renderMoney,
}: {
  planned: string | number | null | undefined;
  sold: string | number | null | undefined;
  currency?: string | null;
  renderMoney: (
    value: string | number | null | undefined,
    currency?: string | null,
  ) => ReactNode;
}) {
  const tx = useUiText();
  return (
    <div className="space-y-2">
      <div>
        <div className="text-[10px] font-semibold uppercase text-neutral-500">
          {tx("Plan")}
        </div>
        {renderMoney(planned, currency)}
      </div>
      <div>
        <div className="text-[10px] font-semibold uppercase text-neutral-500">
          {tx("Sold")}
        </div>
        {renderMoney(sold, currency)}
      </div>
    </div>
  );
}

function MetricValueSkeleton() {
  const tx = useUiText();
  return (
    <div className="mt-3 space-y-2" role="status" aria-label={tx("Loading metric")}>
      <Skeleton className="h-7 w-28" />
      <Skeleton className="h-4 w-20" />
    </div>
  );
}

function ChartSkeleton() {
  const tx = useUiText();
  return (
    <div className="h-72 space-y-4" role="status" aria-label={tx("Loading chart")}>
      <Skeleton className="h-full w-full rounded-[18px]" />
    </div>
  );
}

function ChannelRowsSkeleton() {
  const tx = useUiText();
  return (
    <div className="space-y-3" role="status" aria-label={tx("Loading channel rows")}>
      {Array.from({ length: 2 }, (_, index) => (
        <div key={index} className="grid grid-cols-5 gap-4">
          <Skeleton className="h-5 w-full" />
          <Skeleton className="h-5 w-24" />
          <Skeleton className="h-5 w-24" />
          <Skeleton className="h-5 w-12" />
          <Skeleton className="h-5 w-24" />
        </div>
      ))}
    </div>
  );
}

function AlertsSkeleton() {
  const tx = useUiText();
  return (
    <div className="space-y-3" role="status" aria-label={tx("Loading alerts")}>
      {Array.from({ length: 2 }, (_, index) => (
        <div key={index} className={analyticsTileClass}>
          <Skeleton className="h-5 w-40" />
          <Skeleton className="mt-2 h-4 w-64 max-w-full" />
        </div>
      ))}
    </div>
  );
}

function RecoverableBlock({ text }: { text: string }) {
  return (
    <div className="rounded-[18px] border border-amber-800/60 bg-amber-950/20 p-4 text-sm text-amber-100">
      {text}
    </div>
  );
}
