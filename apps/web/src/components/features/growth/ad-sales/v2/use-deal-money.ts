import { moneyLabel } from "@/lib/features/finance/currency-label";
import { toDisplayMoney } from "@/lib/features/finance/money";
import { useFinanceDisplay } from "@/providers/finance-display-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";

/** Sums as the prototype writes them: «2 700 грн», and cents only when there are some. */
export function useDealMoney() {
  const i18n = useOptionalI18n();
  const { rates } = useFinanceDisplay();
  return (amount: number | string | null | undefined, currency: string) => {
    const shown = toDisplayMoney(amount, currency, rates);
    const text = moneyLabel(shown.amount, shown.currency, i18n?.locale);
    return shown.rateUnavailable ? `${text} · ${i18n?.t("ads.exchangeRateUnavailable") ?? "Exchange rate unavailable"}` : text;
  };
}
