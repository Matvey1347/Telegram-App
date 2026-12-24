"use client";

import { useState, type ReactNode } from "react";
import type { DashboardComparisonMetrics, DisplayMoney } from "@telegram-system/shared";
import { CircleHelp } from "lucide-react";
import { Card } from "@/components/ui/primitives";
import { Modal } from "@/components/ui/modal";
import { DisplayMoneyAmount } from "@/components/ui/display-money-amount";
import { useOptionalI18n } from "@/providers/i18n-provider";
import type { DashboardSummary } from "@/lib/api";
import type { DashboardComparisonPeriod } from "@telegram-system/shared";

const round2 = (value: number) => Math.round(value * 100) / 100;

/** Operating result of the period: ad revenue earned (by placement date, tasks 274/275/281) minus expenses. */
export function operatingResult(
  data: Pick<DashboardSummary, "advertisingRevenueForPeriod" | "cashFlowForPeriod">,
) {
  const spent = data.cashFlowForPeriod?.expenses;
  const earned = data.advertisingRevenueForPeriod;
  if (spent === undefined || earned === undefined) return null;
  return round2(earned - spent);
}

/** The result in the currency the server valued the headline in; both designs show this number. */
export function shownOperatingResult(data: DashboardSummary): DisplayMoney | null {
  const result = operatingResult(data);
  if (result === null) return null;
  const earned = data.displayMoney?.advertisingRevenue;
  const spent = data.displayMoney?.cashFlow?.expenses;
  const shown = earned && spent ? round2(Number(earned.amount) - Number(spent.amount)) : result;
  return { ...(earned ?? { currency: data.primaryCurrency ?? "USD" }), amount: String(shown) };
}

/** Departures of the period and what it takes to win them back at the current request price. */
export function channelRecovery(
  overall: Pick<DashboardComparisonMetrics, "unsubscribed" | "requestPrice" | "breakEvenInvestment"> | undefined,
) {
  if (!overall || overall.unsubscribed === null) return null;
  const { requestPrice: price, breakEvenInvestment: cost } = overall;
  const known = price !== null && price > 0 && cost !== null;
  return {
    unsubscribed: Math.abs(overall.unsubscribed),
    requests: known ? Math.ceil(cost / price) : null,
    cost: known ? cost : null,
  };
}

/** Server-valued money wins (already in the display currency); the raw value is only a fallback. */
function plain(value: number, valued: DisplayMoney | undefined, currency: string) {
  const money = valued ?? { amount: String(value), currency };
  return <DisplayMoneyAmount money={money} compact={false} />;
}

export function DashboardCashDifference({
  data,
  comparison,
  comparisonCurrency,
}: {
  data: DashboardSummary;
  comparison?: DashboardComparisonPeriod;
  /** Currency of the comparison response (the selected display currency). */
  comparisonCurrency?: string;
}) {
  const ru = useOptionalI18n()?.locale === "ru";
  const [open, setOpen] = useState(false);
  const resultMoney = shownOperatingResult(data);
  const cash = data.cashFlowForPeriod;
  if (!resultMoney || !cash) return null;
  const headline = data.displayMoney;
  const currency = data.primaryCurrency ?? "USD";
  const valuedEarned = headline?.advertisingRevenue;
  const valuedSpent = headline?.cashFlow?.expenses;
  const shown = Number(resultMoney.amount);
  const tone = shown > 0 ? "text-emerald-300" : shown < 0 ? "text-rose-300" : "text-white";
  const recovery = channelRecovery(comparison?.overall);
  const noData = ru ? "Нет данных" : "No data";
  const row = (label: ReactNode, value: ReactNode, testId?: string) => (
    <div className="flex justify-between gap-2">
      <dt className="text-neutral-400">{label}</dt>
      <dd className="tabular-nums" data-testid={testId}>{value}</dd>
    </div>
  );
  return (
    <Card>
      <div data-testid="operating-cash-flow">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium text-neutral-300">
          {ru ? "Операционный денежный поток" : "Operating cash flow"}
        </h3>
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={ru ? "Как считается результат" : "How the result is calculated"}
          className="rounded-full p-1 text-neutral-400 hover:text-white"
        >
          <CircleHelp size={18} aria-hidden />
        </button>
      </div>
      <div
        data-testid="cash-difference"
        className={`tabular-nums text-4xl font-semibold tracking-tight sm:text-5xl ${tone}`}
      >
        {shown > 0 ? "+" : ""}
        <DisplayMoneyAmount
          money={resultMoney}
          compact={false}
        />
      </div>
      <dl className="mt-4 space-y-2 text-sm">
        {row(ru ? "Расходы" : "Money spent", plain(cash.expenses, valuedSpent, currency))}
        {row(
          ru ? "Заработано с рекламы" : "Ad revenue earned",
          plain(data.advertisingRevenueForPeriod ?? 0, valuedEarned, currency),
        )}
      </dl>
      <dl className="mt-3 space-y-2 border-t border-neutral-800 pt-3 text-sm">
        {row(
          ru ? "Отписки" : "Unsubscribes",
          recovery ? recovery.unsubscribed.toLocaleString(ru ? "ru-RU" : "en-US") : noData,
          "recovery-unsubscribed",
        )}
        {row(
          ru ? "Залить, чтобы восстановить" : "To refill",
          recovery?.requests != null && recovery.cost != null
            ? ru
              ? <>≈ {recovery.requests.toLocaleString("ru-RU")} заявок · {plain(recovery.cost, undefined, comparisonCurrency ?? currency)}</>
              : <>≈ {recovery.requests.toLocaleString("en-US")} requests · {plain(recovery.cost, undefined, comparisonCurrency ?? currency)}</>
            : noData,
          "recovery-requests",
        )}
      </dl>
      </div>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={ru ? "Операционный денежный поток" : "Operating cash flow"}
        size="sm"
      >
        <p className="text-sm text-neutral-300">
          {ru
            ? "Результат = заработано с рекламы − расходы. Заработано считается по датам размещений, расходы — по датам операций за выбранный период."
            : "Result = ad revenue earned − expenses. Earned is counted by placement date, expenses by transaction date in the selected period."}
        </p>
        <p className="mt-3 text-sm text-neutral-300">
          {ru
            ? "Отписки — фактические уходы подписчиков за период. «Залить» = (отписки − вступления) × цена заявки, цена заявки задана в сравнении периодов; без цены или истории подписчиков — «Нет данных»."
            : "Unsubscribes are actual departures in the period. “To refill” = (departures − joins) × request price (set in the period comparison); without a price or subscriber history it shows “No data”."}
        </p>
      </Modal>
    </Card>
  );
}
