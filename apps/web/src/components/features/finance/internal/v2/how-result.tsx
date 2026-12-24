import type { DisplayMoney } from "@telegram-system/shared";
import { shownOperatingResult } from "@/components/features/operations/dashboard/dashboard-cash-difference";
import { useDashboardPeriod, useDashboardSummary } from "@/components/features/operations/dashboard/use-dashboard-summary";
import { useI18n } from "@/providers/i18n-provider";
import { Amount } from "./accounts";
import { Figures, Window } from "./window";

/** Where the result comes from: the same month figures as Overview and Analytics. */
export function HowResult({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const { data, isLoading } = useDashboardSummary(useDashboardPeriod());
  const result = data && shownOperatingResult(data);
  const currency = data?.primaryCurrency ?? "USD";
  const signed = (money: DisplayMoney, minus = Number(money.amount) < 0) =>
    <>{minus && "−"}<Amount money={{ ...money, amount: String(Math.abs(Number(money.amount))) }} /></>;
  return <Window title={t("money.how")} onClose={onClose}>
    {isLoading ? <p role="status">…</p> : !result ? <p role="alert">{t("money.noResult")}</p> : <>
      <p className="mb-2 text-[13px] text-neutral-500">{t("money.thisMonth")}</p>
      <Figures rows={[
        [t("money.adRevenue"),
          signed(data.displayMoney?.advertisingRevenue ?? { amount: String(data.advertisingRevenueForPeriod), currency })],
        [t("money.allExpenses"),
          signed(data.displayMoney?.cashFlow?.expenses ?? { amount: String(data.cashFlowForPeriod?.expenses), currency }, true)],
        [t("money.result"), <span key="result" className={Number(result.amount) < 0 ? "text-rose-300" : "text-emerald-300"}>{signed(result)}</span>],
      ]} />
    </>}
    <p className="mt-2 text-[13px] text-neutral-500">{t("money.resultNote")}</p>
  </Window>;
}
