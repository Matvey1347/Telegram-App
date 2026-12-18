"use client";

import type { DashboardComparisonPeriod } from "@telegram-system/shared";
import { ArrowDownRight, ArrowUpRight, Minus, MousePointerClick } from "lucide-react";
import { Card, Skeleton } from "@/components/ui/primitives";
import { useOptionalI18n } from "@/providers/i18n-provider";

type Conversion = NonNullable<DashboardComparisonPeriod["botRequestConversion"]>;

/** Ratio (0..1) as a percent string, or null when there is no data. */
export function formatConversionPercent(value: number | null | undefined, locale: string) {
  return value == null || !Number.isFinite(value)
    ? null
    : `${new Intl.NumberFormat(locale, { maximumFractionDigits: value < 0.1 ? 2 : 1 }).format(value * 100)}%`;
}

/** Change against the previous period in percentage points; null when either side has no data. */
export function conversionDeltaPoints(
  current: Conversion | null | undefined,
  previous: Conversion | null | undefined,
) {
  return current?.conversion == null || previous?.conversion == null
    ? null
    : (current.conversion - previous.conversion) * 100;
}

export function DashboardBotConversion({
  periods,
  loading,
}: {
  periods?: DashboardComparisonPeriod[];
  loading?: boolean;
}) {
  const ru = useOptionalI18n()?.locale === "ru";
  const locale = ru ? "ru-RU" : "en-US";
  if (loading && !periods) {
    return (
      <Card>
        <Skeleton className="h-24 w-full" />
      </Card>
    );
  }
  if (!periods) return null;
  const current = periods[0]?.botRequestConversion;
  const previous = periods[1]?.botRequestConversion;
  const value = formatConversionPercent(current?.conversion, locale);
  const delta = conversionDeltaPoints(current, previous);
  const rounded = delta == null ? null : Math.round(delta * 10) / 10;
  const Icon = rounded == null || rounded === 0 ? Minus : rounded > 0 ? ArrowUpRight : ArrowDownRight;
  const tone =
    rounded == null || rounded === 0
      ? "text-neutral-400"
      : rounded > 0
        ? "text-emerald-400"
        : "text-red-400";
  const number = (n: number | null | undefined) =>
    n == null ? "—" : new Intl.NumberFormat(locale).format(n);
  return (
    <Card className="overflow-hidden border-sky-900/70 bg-sky-950/20" data-testid="bot-conversion">
      <h3 className="flex min-w-0 items-center gap-2 text-sm font-medium text-sky-300">
        <MousePointerClick size={18} className="shrink-0" aria-hidden />
        {ru ? "Конверсия в заявки в бота" : "Bot request conversion"}
      </h3>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <span className="text-4xl font-semibold tabular-nums tracking-tight text-white sm:text-5xl">
          {value ?? (ru ? "Нет данных" : "No data")}
        </span>
        {value != null && (
          <span className={`flex items-center gap-1 text-sm font-medium tabular-nums ${tone}`}>
            <Icon size={16} aria-hidden />
            {rounded == null
              ? ru ? "нет данных за прошлый период" : "no previous-period data"
              : `${rounded > 0 ? "+" : ""}${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(rounded)} ${ru ? "п.п. к прошлому периоду" : "pp vs previous period"}`}
          </span>
        )}
      </div>
      <p className="mt-2 text-sm text-neutral-400">
        {value != null
          ? ru
            ? `${number(current?.bot)} из ${number(current?.total)} заявок пришли через бота`
            : `${number(current?.bot)} of ${number(current?.total)} requests came through the bot`
          : ru
            ? "За выбранный период не было заявок."
            : "No join requests in the selected period."}
        {value != null && current?.since
          ? ru
            ? ` Данные с ${current.since.split("-").reverse().join(".")}.`
            : ` Data since ${current.since}.`
          : ""}
      </p>
    </Card>
  );
}
