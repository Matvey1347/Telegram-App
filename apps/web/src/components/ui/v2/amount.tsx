"use client";

import { currencyPresentation, type DisplayMoney } from "@telegram-system/shared";
import { toDisplayMoney } from "@/lib/features/finance/money";
import { useFinanceDisplay } from "@/providers/finance-display-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";

/** Money of the v2 design: grouped in the interface language, no empty cents. */
export function Amount({ money }: { money: DisplayMoney }) {
  const ru = useOptionalI18n()?.locale === "ru";
  const shown = toDisplayMoney(money.amount, money.currency, useFinanceDisplay().rates);
  const number = shown.amount.toLocaleString(ru ? "ru" : "en", { maximumFractionDigits: 2 });
  return <>{number} {currencyPresentation(shown.currency).symbol}
    {(shown.rateUnavailable || money.rateUnavailable) && <small> · {ru ? "Курс недоступен" : "Rate unavailable"}</small>}
  </>;
}
