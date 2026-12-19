"use client";

import { useState, type ReactNode } from "react";
import type {
  DashboardComparisonMetrics,
  DashboardComparison as DashboardComparisonResponse,
  DashboardRequestPrice,
} from "@telegram-system/shared";
import {
  ArrowDownRight,
  ArrowUpRight,
  ChartNoAxesCombined,
  ShoppingCart,
} from "lucide-react";
import { Card, FormField, Select } from "@/components/ui/primitives";
import { formatFinanceAmount } from "@/lib/features/finance/money";
import { useOptionalI18n } from "@/providers/i18n-provider";

import {
  deltaTone,
  directionHint,
  toneClass,
} from "./dashboard-metric-direction";
import { DashboardRequestPriceInput } from "./dashboard-request-price-input";
import { DashboardSalesDestinationChart } from "./dashboard-sales-destination-chart";

type Metric = {
  key: keyof DashboardComparisonMetrics;
  ru: string;
  en: string;
  money?: boolean;
};
const METRICS: Metric[] = [
  { key: "earned", ru: "Заработано", en: "Earned", money: true },
  { key: "unsubscribed", ru: "Отписки", en: "Unsubscribes" },
  { key: "reach24", ru: "Средний охват · 24 ч", en: "Average reach · 24h" },
  { key: "reach48", ru: "Средний охват · 48 ч", en: "Average reach · 48h" },
  { key: "reach72", ru: "Средний охват · 72 ч", en: "Average reach · 72h" },
  {
    key: "requestPrice",
    ru: "Цена заявки",
    en: "Cost per request",
    money: true,
  },
  {
    key: "breakEvenInvestment",
    ru: "Вложения для точки нуля",
    en: "Break-even investment",
    money: true,
  },
];

type ComparisonRow = {
  key: string;
  /** Present for metrics with a known good direction; colours the delta. */
  metricKey?: keyof DashboardComparisonMetrics;
  label: string;
  values: (number | null)[];
  money?: boolean;
  coverage?: ({ measured: number; total: number } | undefined)[];
};
function ComparisonTable({
  rows,
  periods,
  currency,
  ru,
}: {
  rows: ComparisonRow[];
  periods: DashboardComparisonResponse["periods"];
  currency: string;
  ru: boolean;
}) {
  const count = (value: number | null, signed = false) =>
    value == null
      ? "—"
      : new Intl.NumberFormat(ru ? "ru-RU" : "en-US", {
          maximumFractionDigits: 1,
          signDisplay: signed ? "exceptZero" : "auto",
        }).format(value);
  const value = (
    amount: number | null,
    money?: boolean,
    signed = false,
  ): ReactNode =>
    money && amount !== null
      ? formatFinanceAmount(amount, currency, signed ? "exceptZero" : "auto")
      : count(amount, signed);
  return (
    <div className="overflow-x-auto rounded-lg border border-neutral-800">
      <table className="w-full min-w-[560px] text-sm">
        <thead className="bg-neutral-900 text-neutral-400">
          <tr>
            <th scope="col" className="px-3 py-3 text-left font-medium">
              {ru ? "Метрика" : "Metric"}
            </th>
            {periods.map((period, index) => (
              <th
                scope="col"
                key={period.from}
                className="px-3 py-3 text-right font-medium"
              >
                <span
                  className={index === 0 ? "text-blue-300" : "text-neutral-300"}
                >
                  {
                    (ru
                      ? ["Текущий", "Прошлый", "Позапрошлый"]
                      : ["Current", "Previous", "Two periods ago"])[index]
                  }
                </span>
                <span className="mt-1 block whitespace-nowrap text-xs font-normal">
                  {period.from.slice(0, 10)} — {period.to.slice(0, 10)}
                </span>
                {period.partial && (
                  <span className="mt-1 block text-xs font-normal text-amber-300">
                    {ru ? "Неполный период" : "Partial period"}
                    {period.completedThrough
                      ? ` · ${period.completedThrough}`
                      : ""}
                  </span>
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-800">
          {rows.map((row) => (
            <tr key={row.key}>
              <th
                scope="row"
                className="px-3 py-3 text-left font-medium text-neutral-300"
              >
                {row.label}
              </th>
              {periods.map((period, index) => {
                const amount = row.values[index] ?? null;
                const prior = row.values[index + 1] ?? null;
                const coverage = row.coverage?.[index];
                const priorCoverage = row.coverage?.[index + 1];
                const incomplete = Boolean(
                  coverage && coverage.measured < coverage.total,
                );
                const priorIncomplete = Boolean(
                  priorCoverage && priorCoverage.measured < priorCoverage.total,
                );
                const delta =
                  amount == null ||
                  prior == null ||
                  incomplete ||
                  priorIncomplete
                    ? null
                    : amount - prior;
                return (
                  <td
                    key={period.from}
                    className="px-3 py-3 text-right tabular-nums"
                  >
                    <div className="font-semibold text-neutral-100">
                      {value(amount, row.money)}
                    </div>
                    {incomplete && coverage && (
                      <span className="mt-1 block text-xs text-amber-300">
                        {ru ? "Измерено" : "Measured"} {coverage.measured}/
                        {coverage.total}
                      </span>
                    )}
                    {delta != null && (
                      <span
                        data-testid={`delta-${row.key}-${index}`}
                        title={
                          row.metricKey
                            ? directionHint(row.metricKey, ru)
                            : undefined
                        }
                        className={`mt-1 flex items-center justify-end gap-1 text-xs ${
                          row.metricKey
                            ? toneClass(deltaTone(row.metricKey, delta))
                            : "text-neutral-400"
                        }`}
                      >
                        {delta > 0 ? (
                          <ArrowUpRight size={13} aria-hidden />
                        ) : delta < 0 ? (
                          <ArrowDownRight size={13} aria-hidden />
                        ) : null}
                        {value(delta, row.money, true)}
                      </span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function DashboardComparison({
  data,
  savedPrice,
  canEditPrice,
  onSavePrice,
}: {
  data: DashboardComparisonResponse;
  savedPrice?: DashboardRequestPrice | null;
  canEditPrice?: boolean;
  onSavePrice: (price: DashboardRequestPrice) => Promise<DashboardRequestPrice>;
}) {
  const i18n = useOptionalI18n();
  const ru = i18n?.locale === "ru";
  const accountingCurrency = data.accountingCurrency ?? data.currency;
  const russian = Boolean(ru);
  const [channelId, setChannelId] = useState("");
  const channels = [
    ...new Map(
      data.periods
        .flatMap((period) => period.channels)
        .map((channel) => [channel.id, channel]),
    ).values(),
  ];
  const selected = channels.some((channel) => channel.id === channelId)
    ? channelId
    : (channels[0]?.id ?? "");
  const makeRows = (
    getMetrics: (
      period: DashboardComparisonResponse["periods"][number],
    ) => DashboardComparisonMetrics | undefined,
    overall = false,
  ) =>
    METRICS.map((metric) => ({
      key: metric.key,
      metricKey: metric.key,
      label: ru ? metric.ru : metric.en,
      money: metric.money,
      coverage:
        overall &&
        (metric.key === "unsubscribed" || metric.key === "breakEvenInvestment")
          ? data.periods.map(
              (period) =>
                period.coverage?.[
                  metric.key as "unsubscribed" | "breakEvenInvestment"
                ],
            )
          : undefined,
      values: data.periods.map(
        (period) => getMetrics(period)?.[metric.key] ?? null,
      ),
    }));
  const selectedPeriodSales = data.periods[0]?.sales;
  const salesFields = [
    ["sold", "Продано реклам", "Ads sold", false],
    ["internal", "Внутренние размещения", "Internal placements", false],
    ["external", "Внешние размещения", "External placements", false],
    ["averageCheck", "Средний чек", "Average check", true],
    ["repeatClients", "Повторные клиенты", "Repeat clients", false],
  ] as const;
  return (
    <>
      <Card className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-semibold text-white">
              <ChartNoAxesCombined size={19} className="text-blue-300" />
              {ru ? "Эффективность каналов" : "Channel performance"}
            </h2>
            <p className="mt-1 text-sm text-neutral-400">
              {ru
                ? "Три сопоставимых периода. Рекламная выручка учитывается по датам размещений, включая оплаченные запланированные размещения. Под значением — изменение к предыдущему: зелёное — к лучшему, красное — к худшему (для цены заявки и вложений рост красный). «—» означает отсутствие подтверждённых данных. Неполные итоги отмечены покрытием; разница для них не рассчитывается."
                : "Three comparable periods. Advertising revenue follows placement dates, including scheduled paid placements. Each value shows its change versus the preceding period; green is a good change, red a bad one (for cost metrics a rise is red). A dash means unverified or missing data. Partial totals show coverage and omit deltas."}
            </p>
          </div>
          <DashboardRequestPriceInput
            key={savedPrice?.currency ?? accountingCurrency}
            price={savedPrice}
            currency={accountingCurrency}
            enabled={canEditPrice}
            save={onSavePrice}
          />
        </div>
        {data.rateUnavailable && (
          <p role="status" className="text-sm text-neutral-400">
            {i18n?.t("ads.exchangeRateUnavailable") ?? "Exchange rate unavailable"}
          </p>
        )}
        <h3 className="font-semibold text-neutral-200">
          {ru ? "Все каналы" : "All channels"}
        </h3>
        <ComparisonTable
          rows={makeRows((period) => period.overall, true)}
          periods={data.periods}
          currency={data.currency}
          ru={russian}
        />
        {channels.length > 0 && (
          <>
            <div className="max-w-sm">
              <FormField
                label={ru ? "По отдельному каналу" : "Individual channel"}
              >
                <Select
                  value={selected}
                  onChange={(event) => setChannelId(event.target.value)}
                >
                  {channels.map((channel) => (
                    <option
                      key={channel.id}
                      value={channel.id}
                      data-icon-url={channel.photoUrl ?? undefined}
                    >
                      {channel.title}
                    </option>
                  ))}
                </Select>
              </FormField>
            </div>
            <ComparisonTable
              rows={makeRows(
                (period) =>
                  period.channels.find((channel) => channel.id === selected)
                    ?.metrics,
              )}
              periods={data.periods}
              currency={data.currency}
              ru={russian}
            />
          </>
        )}
        <p className="text-xs text-neutral-500">
          {ru
            ? "Отписки — только фактические уходы, всегда отрицательные или ноль. Вложения для точки нуля — стоимость восполнения чистого снижения аудитории по текущей сохранённой цене заявки для всех периодов. Охваты считаются по измеренным постам."
            : "Unsubscribes are actual departures, always negative or zero. Break-even investment is the cost of replacing net audience decline at the currently saved request price for every period. Reach uses measured posts only."}
        </p>
      </Card>
      {data.periods.some((period) => period.sales) && (
        <Card className="space-y-4">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-white">
            <ShoppingCart size={18} className="text-sky-300" />
            {ru ? "Продажи рекламы" : "Advertising sales"}
          </h2>
          {selectedPeriodSales && (
            <DashboardSalesDestinationChart
              external={selectedPeriodSales.external}
              internal={selectedPeriodSales.internal}
            />
          )}
          <ComparisonTable
            rows={salesFields.map(([key, labelRu, labelEn, money]) => ({
              key,
              label: ru ? labelRu : labelEn,
              money,
              values: data.periods.map((period) => period.sales?.[key] ?? null),
            }))}
            periods={data.periods}
            currency={data.currency}
            ru={russian}
          />
        </Card>
      )}
    </>
  );
}
