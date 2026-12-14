"use client";

import type { DisplayMoney } from "@telegram-system/shared";
import { formatCompactMoney, formatFinanceAmount } from "@/lib/features/finance/money";
import { useOptionalI18n } from "@/providers/i18n-provider";

export function DisplayMoneyAmount({ money, compact = true }: { money: DisplayMoney; compact?: boolean }) {
  const i18n = useOptionalI18n();
  return (
    <>
      {compact
        ? formatCompactMoney(money.amount, money.currency)
        : formatFinanceAmount(Number(money.amount), money.currency)}
      {money.rateUnavailable ? (
        <span className="ml-1 text-[0.85em] text-neutral-400">
          {i18n?.t("ads.exchangeRateUnavailable") ?? "Exchange rate unavailable"}
        </span>
      ) : null}
    </>
  );
}
