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
import {
  Card,
  FormField,
  Input,
  Button,
  Select,
} from "@/components/ui/primitives";
import { CurrencyAmount } from "@/components/ui/currency-amount";
import { useOptionalI18n } from "@/providers/i18n-provider";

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
  label: string;
  values: (number | null)[];
  money?: boolean;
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
    money ? (
      <CurrencyAmount
        amount={amount}
        currency={currency}
        fallbackCurrency={currency}
        displayOnly
        signDisplay={signed ? "exceptZero" : "auto"}
        className="tabular-nums"
      />
    ) : (
      count(amount, signed)
    );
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
                const delta =
                  amount == null || prior == null ? null : amount - prior;
                return (
                  <td
                    key={period.from}
                    className="px-3 py-3 text-right tabular-nums"
                  >
                    <div className="font-semibold text-neutral-100">
                      {value(amount, row.money)}
                    </div>
                    {delta != null && (
                      <span className="mt-1 flex items-center justify-end gap-1 text-xs text-neutral-400">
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

function RequestPrice({
  price,
  currency,
  enabled,
  save,
}: {
  price?: DashboardRequestPrice | null;
  currency: string;
  enabled?: boolean;
  save: (price: DashboardRequestPrice) => Promise<DashboardRequestPrice>;
}) {
  const ru = useOptionalI18n()?.locale === "ru";
  const [draft, setDraft] = useState<string | null>(null);
  const [state, setState] = useState<"saving" | "saved" | "error" | null>(null);
  const actualCurrency = price?.currency ?? currency;
  const raw = draft ?? (price ? String(price.amount) : "");
  const amount = Number(raw.replace(",", "."));
  const valid = /^\d+(?:[.,]\d{0,6})?$/.test(raw) && amount <= 999_999_999;
  if (!enabled && !price) return null;
  return (
    <div className="flex flex-wrap items-end gap-2">
      <FormField
        label={`${ru ? "Сохранённая цена заявки" : "Saved cost per request"} (${actualCurrency})`}
      >
        <Input
          value={raw}
          inputMode="decimal"
          readOnly={!enabled}
          disabled={state === "saving"}
          onChange={(e) => {
            setDraft(e.target.value);
            setState(null);
          }}
        />
      </FormField>
      {enabled && (
        <Button
          disabled={!valid || amount === price?.amount || state === "saving"}
          onClick={async () => {
            setState("saving");
            try {
              await save({ amount, currency: actualCurrency });
              setDraft(null);
              setState("saved");
            } catch {
              setState("error");
            }
          }}
        >
          {ru ? "Сохранить" : "Save"}
        </Button>
      )}
      {state === "error" && (
        <span role="alert" className="text-sm text-rose-300">
          {ru ? "Не удалось сохранить" : "Could not save"}
        </span>
      )}
      {state === "saved" && (
        <span role="status" className="text-sm text-emerald-300">
          {ru ? "Сохранено" : "Saved"}
        </span>
      )}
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
  const ru = useOptionalI18n()?.locale === "ru";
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
  ) =>
    METRICS.map((metric) => ({
      key: metric.key,
      label: ru ? metric.ru : metric.en,
      money: metric.money,
      values: data.periods.map(
        (period) => getMetrics(period)?.[metric.key] ?? null,
      ),
    }));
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
                ? "Три сопоставимых периода. Под значением — изменение к предыдущему. «—» означает отсутствие подтверждённых данных."
                : "Three comparable periods. Each value shows its change versus the preceding period. A dash means unverified or missing data."}
            </p>
          </div>
          <RequestPrice
            key={savedPrice?.currency ?? data.currency}
            price={savedPrice}
            currency={data.currency}
            enabled={canEditPrice}
            save={onSavePrice}
          />
        </div>
        <h3 className="font-semibold text-neutral-200">
          {ru ? "Все каналы" : "All channels"}
        </h3>
        <ComparisonTable
          rows={makeRows((period) => period.overall)}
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
