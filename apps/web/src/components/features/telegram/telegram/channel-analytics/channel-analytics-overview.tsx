"use client";

import { moneyLabel, moneyNumber } from "@/lib/features/finance/currency-label";
import { Fragment, type ReactNode } from "react";
import { DisplayMoneyAmount } from "@/components/ui/display-money-amount";
import type { TelegramChannel, TelegramChannelFinancialSummary } from "@/lib/api";
import { Skeleton } from "@/components/ui/primitives";
import {
  toNumber,
  formatNumber,
  formatNullableNumber,
  formatPercent,
  hasNumericValue,
  hasPositiveValue,
  dataQualityBadgeClass,
} from "./channel-analytics-format";
import { SimplePanel, SnapshotItem } from "./channel-analytics-primitives";
import type { SettingsState } from "./use-channel-analytics-queries";
import { useUiText } from "@/i18n/ui-text";

export function OverviewPanelSkeleton({ title }: { title: string }) {
  return (
    <SimplePanel title={title}>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(136px,100%),1fr))] gap-2">
        {Array.from({ length: 8 }, (_, index) => (
          <div
            key={index}
            className="min-h-[58px] rounded-lg border border-slate-800 bg-slate-900/25 px-2.5 py-2"
          >
            <Skeleton className="h-3 w-24" />
            <Skeleton className="mt-3 h-6 w-20" />
          </div>
        ))}
      </div>
    </SimplePanel>
  );
}

function OverviewGrid({ children }: { children: ReactNode }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(136px,100%),1fr))] gap-2">
      {children}
    </div>
  );
}

export function AudienceOverview({ audience }: { audience: any }) {
  const tx = useUiText();
  return (
    <SimplePanel title={tx("Audience overview")}>
      {audience?.dataQualityWarning ? (
        <div className="mb-2 rounded-lg border border-amber-700/70 bg-amber-950/30 px-3 py-2 text-xs font-medium text-amber-100">
          {tx(audience.dataQualityWarning)}
        </div>
      ) : null}
      <OverviewGrid>
        <SnapshotItem
          label={tx("Subscribers")}
          value={formatNullableNumber(audience?.subscribersCount)}
        />
        <SnapshotItem
          label={tx("Known fake subscribers")}
          value={formatNumber(audience?.knownFakeSubscribersCount)}
        />
        <SnapshotItem
          label={tx("Effective subscribers")}
          value={formatNullableNumber(audience?.effectiveSubscribersCount)}
        />
        <SnapshotItem
          label={tx("Own views per post")}
          value={formatNumber(audience?.ownViewsPerPost)}
        />
        <SnapshotItem
          label={tx("Own reactions per post")}
          value={formatNumber(audience?.ownReactionsPerPost)}
        />
        <SnapshotItem
          label={tx("Active subscribers")}
          value={formatNullableNumber(audience?.activeSubscribersEstimate)}
        />
        <SnapshotItem
          label={tx("Raw active estimate")}
          value={formatNullableNumber(audience?.rawActiveSubscribersEstimate)}
        />
        <SnapshotItem
          label={tx("Capped active estimate")}
          value={formatNullableNumber(
            audience?.cappedActiveSubscribersEstimate,
          )}
        />
        <SnapshotItem
          label={tx("Paid active estimate")}
          value={formatNullableNumber(audience?.paidActiveSubscribersEstimate)}
        />
        <SnapshotItem
          label={tx("View rate")}
          value={formatPercent(audience?.viewRate)}
        />
        <SnapshotItem
          label={tx("Raw view rate")}
          value={formatPercent(audience?.rawViewRate)}
        />
        <SnapshotItem
          label={tx("Capped view rate")}
          value={formatPercent(audience?.cappedViewRate)}
        />
        <SnapshotItem
          label={tx("Avg adjusted views")}
          value={formatNullableNumber(audience?.avgViewsAdjusted, 1)}
        />
        <SnapshotItem
          label={tx("Avg adjusted reactions")}
          value={formatNullableNumber(audience?.avgReactionsAdjusted, 1)}
        />
        <div className="min-h-[58px] rounded-lg border border-slate-800 bg-slate-900/25 px-2.5 py-2">
          <p className="text-xs text-slate-400">{tx("Data quality")}</p>
          <span
            className={`mt-1 inline-flex rounded border px-2 py-0.5 text-xs ${dataQualityBadgeClass(audience?.dataQuality)}`}
          >
            {audience?.dataQuality ? tx(audience.dataQuality) : "-"}
          </span>
          {audience?.subscriberBaseQuality ? (
            <p className="mt-1 truncate text-xs text-slate-400">
              {tx("Subscriber base:")} {tx(audience.subscriberBaseQuality)}
            </p>
          ) : null}
        </div>
        <SnapshotItem
          label={tx("Posts window")}
          value={`${formatNumber(audience?.postsUsed)} / ${formatNumber(audience?.postsWindow)}`}
        />
      </OverviewGrid>
    </SimplePanel>
  );
}

export function FinancialOverview({
  summary,
  channel,
  hasKpi,
  settings,
}: {
  summary?: TelegramChannelFinancialSummary;
  channel?: TelegramChannel | null;
  hasKpi: boolean;
  settings: SettingsState;
}) {
  const tx = useUiText();
  const currency = summary?.currency || settings.kpiCurrency || "USD";
  const purchase = channel?.purchaseTransaction;
  const purchaseAmount = toNumber(summary?.acquisitionCost ?? purchase?.amount);
  const adSpend = toNumber(summary?.totalAdSpend);
  const totalSpend = toNumber(summary?.totalSpend);
  const hasPaidLaunches = toNumber(summary?.campaignsCount) > 0 || adSpend > 0;
  const hasPurchaseExpense = purchaseAmount > 0;
  if (!hasKpi && !hasPaidLaunches && !hasPurchaseExpense) return null;
  const moneyValue = (
    field: keyof NonNullable<TelegramChannelFinancialSummary["displayMoney"]>,
    amount: string | number | null | undefined,
    source = currency,
  ) => {
    const valued = summary?.displayMoney?.[field];
    return valued || amount != null ? <DisplayMoneyAmount compact={false} money={valued ?? {
      amount: String(amount), currency: source,
    }} /> : "—";
  };
  const metrics = [
    {
      key: "totalSpend",
      show: totalSpend > 0,
      node: <SnapshotItem label={tx("Total spend")} value={moneyValue("totalSpend", totalSpend)} />,
    },
    {
      key: "purchase",
      show: hasPurchaseExpense,
      node: (
        <SnapshotItem
          label={tx("Channel purchase")}
          value={moneyValue("acquisitionCost", purchaseAmount, summary?.acquisitionCost == null ? purchase?.currency : currency)}
        />
      ),
    },
    {
      key: "spend",
      show: adSpend > 0,
      node: <SnapshotItem label={tx("Ad spend")} value={moneyValue("totalAdSpend", adSpend)} />,
    },
    {
      key: "campaigns",
      show: hasPositiveValue(summary?.campaignsCount),
      node: (
        <SnapshotItem
          label={tx("Campaigns count")}
          value={formatNumber(summary?.campaignsCount)}
        />
      ),
    },
    {
      key: "joined",
      show: hasPositiveValue(summary?.totalJoinedSubscribers),
      node: (
        <SnapshotItem
          label={tx("Total joined subscribers")}
          value={formatNumber(summary?.totalJoinedSubscribers)}
        />
      ),
    },
    {
      key: "pending",
      show: hasPositiveValue(summary?.totalPendingSubscribers),
      node: (
        <SnapshotItem
          label={tx("Total pending requests")}
          value={formatNumber(summary?.totalPendingSubscribers)}
        />
      ),
    },
    {
      key: "attributed",
      show:
        hasPositiveValue(summary?.totalAttributedSubscribers) &&
        toNumber(summary?.totalAttributedSubscribers) !==
          toNumber(summary?.totalJoinedSubscribers),
      node: (
        <SnapshotItem
          label={tx("Total attributed subscribers")}
          value={formatNumber(summary?.totalAttributedSubscribers)}
        />
      ),
    },
    {
      key: "active",
      show: hasPositiveValue(summary?.paidActiveSubscribersEstimate),
      node: (
        <SnapshotItem
          label={tx("Active subscribers from ads")}
          value={formatNullableNumber(summary?.paidActiveSubscribersEstimate)}
        />
      ),
    },
    {
      key: "avgCpa",
      show: hasNumericValue(summary?.avgCpa),
      node: (
        <SnapshotItem label={tx("Avg CPA")} value={moneyValue("avgCpa", summary?.avgCpa)} />
      ),
    },
    {
      key: "activeCpa",
      show: hasNumericValue(summary?.activeCpa),
      node: (
        <SnapshotItem
          label={tx("Active CPA")}
          value={moneyValue("activeCpa", summary?.activeCpa)}
        />
      ),
    },
    {
      key: "activeRate",
      show: hasNumericValue(summary?.avgActiveRate),
      node: (
        <SnapshotItem
          label={tx("Avg active rate")}
          value={formatPercent(summary?.avgActiveRate)}
        />
      ),
    },
    {
      key: "retention",
      show: hasNumericValue(summary?.avgRetention7d),
      node: (
        <SnapshotItem
          label={tx("Avg retention 7d")}
          value={formatPercent(summary?.avgRetention7d)}
        />
      ),
    },
  ].filter((metric) => metric.show);
  const showKpiStatus =
    hasKpi && summary?.kpiStatus && summary.kpiStatus !== "unknown";
  return (
    <SimplePanel title={tx("KPI / Financial overview")}>
      {hasKpi && !hasPaidLaunches && !hasPurchaseExpense ? (
        <div className="mb-2 rounded-lg border border-slate-800 bg-slate-900/30 px-3 py-2 text-xs text-slate-300">
          {tx("No paid launches yet.")}
        </div>
      ) : null}
      {metrics.length || showKpiStatus ? (
        <div className="space-y-2">
          <OverviewGrid>
            {metrics.map((metric) => (
              <Fragment key={metric.key}>{metric.node}</Fragment>
            ))}
            {showKpiStatus ? (
              <div className="min-h-[58px] rounded-lg border border-slate-800 bg-slate-900/25 px-2.5 py-2">
                <p className="text-xs text-slate-400">{tx("KPI status")}</p>
                <span
                  className={`mt-1 inline-flex rounded border px-2 py-0.5 text-xs ${kpiBadgeClass(summary?.kpiStatus)}`}
                >
                  {summary?.kpiLabel ? tx(summary.kpiLabel) : "-"}
                </span>
              </div>
            ) : null}
          </OverviewGrid>
          {hasKpi ? <KpiTargetsInline settings={settings} /> : null}
        </div>
      ) : null}
    </SimplePanel>
  );
}

export function KpiTargetsInline({ settings }: { settings: SettingsState }) {
  const tx = useUiText();
  const goodTo = settings.targetCpa;
  const stopFrom = settings.stopCpaFrom;
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(150px,100%),1fr))] gap-2">
      <KpiTarget
        tone="good"
        label={tx("Target CPA")}
        display={
          goodTo ? tx("to {value}", { value: moneyLabel(Number(goodTo), settings.kpiCurrency) }) : "-"
        }
        compact
      />
      <KpiTarget
        tone="warn"
        label={tx("Acceptable CPA")}
        display={
          goodTo && stopFrom
            ? `${moneyNumber(Number(goodTo))}–${moneyLabel(Number(stopFrom), settings.kpiCurrency)}`
            : "-"
        }
        compact
      />
      <KpiTarget
        tone="bad"
        label={tx("Stop CPA")}
        display={
          stopFrom
            ? tx("from {value}", { value: moneyLabel(Number(stopFrom), settings.kpiCurrency) })
            : "-"
        }
        compact
      />
    </div>
  );
}

function KpiTarget({
  tone,
  label,
  display,
  compact = false,
}: {
  tone: "good" | "warn" | "bad";
  label: string;
  display: string;
  compact?: boolean;
}) {
  const toneClass = {
    good: "border-emerald-800/80 bg-emerald-950/30 text-emerald-200",
    warn: "border-yellow-800/80 bg-yellow-950/30 text-yellow-200",
    bad: "border-rose-800/80 bg-rose-950/30 text-rose-200",
  }[tone];
  return (
    <div
      className={`rounded-lg border ${compact ? "px-2.5 py-2" : "p-3"} ${toneClass}`}
    >
      <p className="text-xs opacity-80">{label}</p>
      <p
        className={
          compact ? "mt-1 text-sm font-semibold" : "mt-1 text-lg font-semibold"
        }
      >
        {display}
      </p>
    </div>
  );
}

function kpiBadgeClass(status?: string) {
  if (status === "good") return "border-emerald-700 text-emerald-200";
  if (status === "acceptable") return "border-yellow-700 text-yellow-200";
  if (status === "bad") return "border-rose-700 text-rose-200";
  return "border-slate-700 text-slate-300";
}
