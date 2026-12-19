"use client";

import { useState, type ReactNode } from "react";
import type { DisplayMoney } from "@telegram-system/shared";
import { CircleHelp } from "lucide-react";
import { Card } from "@/components/ui/primitives";
import { Modal } from "@/components/ui/modal";
import { DisplayMoneyAmount } from "@/components/ui/display-money-amount";
import { useOptionalI18n } from "@/providers/i18n-provider";
import type { DashboardSummary } from "@/lib/api";

/** Cash received from ads minus ad revenue (docs/telegram/AD_REVENUE_VS_CASH.md). */
export function cashDifference(
  data: Pick<DashboardSummary, "advertisingRevenueForPeriod" | "cashFlowForPeriod">,
) {
  const received = data.cashFlowForPeriod?.advertising;
  const earned = data.advertisingRevenueForPeriod;
  if (received === undefined || earned === undefined) return null;
  return Math.round((received - earned) * 100) / 100;
}

function signedMoney(value: number, valued: DisplayMoney | undefined, currency: string) {
  const money = valued ?? { amount: String(value), currency };
  return (
    <DisplayMoneyAmount
      money={{ ...money, amount: String(value) }}
      compact={false}
    />
  );
}

export function DashboardCashDifference({ data }: { data: DashboardSummary }) {
  const ru = useOptionalI18n()?.locale === "ru";
  const [open, setOpen] = useState(false);
  const difference = cashDifference(data);
  const cash = data.cashFlowForPeriod;
  if (difference === null || !cash) return null;
  const headline = data.displayMoney;
  const currency = data.primaryCurrency ?? "USD";
  // Headline amounts are valued by the server; rebuild the difference in the
  // same display currency from the two valued ad figures.
  const valuedReceived = headline?.cashFlow?.advertising;
  const valuedEarned = headline?.advertisingRevenue;
  const shown =
    valuedReceived && valuedEarned
      ? Math.round((Number(valuedReceived.amount) - Number(valuedEarned.amount)) * 100) / 100
      : difference;
  const tone =
    shown > 0 ? "text-emerald-300" : shown < 0 ? "text-rose-300" : "text-white";
  const money = (value: number, valued?: DisplayMoney) => signedMoney(value, valued, currency);
  const row = (label: ReactNode, value: ReactNode, strong = false, sub = false) => (
    <div
      className={`flex justify-between gap-2 ${strong ? "border-t border-neutral-800 pt-2 font-semibold" : ""} ${sub ? "pl-3 text-neutral-400" : ""}`}
    >
      <dt>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
  return (
    <Card>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium text-neutral-300">
          {ru ? "Операционный денежный поток" : "Operating cash flow"}
        </h3>
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={ru ? "Как считается разница" : "How the difference is calculated"}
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
        {money(shown, headline?.cashFlow?.advertising)}
      </div>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={ru ? "Операционный денежный поток" : "Operating cash flow"}
        size="sm"
      >
        <dl className="space-y-2 text-sm">
          {row(ru ? "Поступления" : "Money received", money(cash.income, headline?.cashFlow?.income))}
          {row(ru ? "из них от рекламы" : "of which advertising", money(cash.advertising ?? 0, headline?.cashFlow?.advertising), false, true)}
          {row(ru ? "Расходы" : "Money spent", money(cash.expenses, headline?.cashFlow?.expenses))}
          {row(ru ? "Чистый операционный поток" : "Net operating cash flow", money(cash.net, headline?.cashFlow?.net), true)}
          {row(ru ? "Заработано с рекламы" : "Ad revenue earned", money(data.advertisingRevenueForPeriod ?? 0, headline?.advertisingRevenue))}
          {row(ru ? "Разница" : "Difference", money(shown, headline?.cashFlow?.advertising), true)}
        </dl>
        <p className="mt-3 text-sm text-neutral-300">
          {ru
            ? "Разница = поступило от рекламы − заработано с рекламы. Заработано считается по датам размещений, поступления — по датам оплат: оплаты, полученные в другом периоде, дают разницу."
            : "Difference = cash received from ads − ad revenue earned. Earned is counted by placement date, cash by payment date: payments received in another period make the difference."}
        </p>
      </Modal>
    </Card>
  );
}
