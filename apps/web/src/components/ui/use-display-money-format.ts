"use client";

import { useCallback } from "react";
import type { CurrencyDisplayMode } from "@/lib/api";
import { formatDisplayMoney } from "@/lib/features/finance/money";
import { useFinanceDisplay } from "@/providers/finance-display-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";

/** Money formatter that shows CNY as UAH using the finance display rates (R9443). */
export function useDisplayMoneyFormat() {
  const rates = useFinanceDisplay().rates;
  const i18n = useOptionalI18n();
  const locale = i18n?.locale;
  const rateNote = i18n?.t("ads.exchangeRateUnavailable") ?? "Exchange rate unavailable";
  return useCallback(
    (
      amount: number | string | null | undefined,
      currency: string | null | undefined,
      mode: CurrencyDisplayMode = "code",
      options: { compact?: boolean } = {},
    ) => formatDisplayMoney(amount, currency, rates, mode, { ...options, rateNote, locale }),
    [rates, rateNote, locale],
  );
}
