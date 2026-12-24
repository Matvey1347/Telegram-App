import type { DisplayMoney } from "@telegram-system/shared";
import { shownOperatingResult } from "@/components/features/operations/dashboard/dashboard-cash-difference";
import { useDashboardPeriod, useDashboardSummary } from "@/components/features/operations/dashboard/use-dashboard-summary";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { Amount } from "./accounts";
import { Figures, Window } from "./window";

/** Where the result comes from: the same month figures as Overview and Analytics. */
export function HowResult({ onClose }: { onClose: () => void }) {
  const ru = useOptionalI18n()?.locale === "ru";
  const { data, isLoading } = useDashboardSummary(useDashboardPeriod());
  const result = data && shownOperatingResult(data);
  const currency = data?.primaryCurrency ?? "USD";
  const signed = (money: DisplayMoney, minus = Number(money.amount) < 0) =>
    <>{minus && "−"}<Amount money={{ ...money, amount: String(Math.abs(Number(money.amount))) }} /></>;
  return <Window title={ru ? "Как считается результат" : "How the result is counted"} onClose={onClose}>
    {isLoading ? <p role="status">…</p> : !result ? <p role="alert">{ru ? "Нет данных или доступа к ним" : "No data, or no access to it"}</p> : <>
      <p className="mb-2 text-[13px] text-neutral-500">{ru ? "За этот месяц" : "This month"}</p>
      <Figures rows={[
        [ru ? "Заработано с рекламы" : "Ad revenue earned",
          signed(data.displayMoney?.advertisingRevenue ?? { amount: String(data.advertisingRevenueForPeriod), currency })],
        [ru ? "Все расходы" : "All expenses",
          signed(data.displayMoney?.cashFlow?.expenses ?? { amount: String(data.cashFlowForPeriod?.expenses), currency }, true)],
        [ru ? "Результат" : "Result", <span key="result" className={Number(result.amount) < 0 ? "text-rose-300" : "text-emerald-300"}>{signed(result)}</span>],
      ]} />
    </>}
    <p className="mt-2 text-[13px] text-neutral-500">{ru ? "Инвестиции и переводы между счетами сюда не входят: это не заработок."
      : "Investments and transfers between accounts are not included: they are not earnings."}</p>
  </Window>;
}
