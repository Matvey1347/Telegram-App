"use client";

import type { DisplayMoney } from "@telegram-system/shared";
import { formatCompactMoney } from "@/lib/features/finance/money";
import { useOptionalI18n } from "@/providers/i18n-provider";

export function DisplayMoneyAmount({ money }: { money: DisplayMoney }) {
  const i18n = useOptionalI18n();
  return (
    <>
      {formatCompactMoney(money.amount, money.currency)}
      {money.rateUnavailable ? (
        <span className="ml-1 text-[0.85em] text-neutral-400">
          {i18n?.t("ads.exchangeRateUnavailable") ?? "Exchange rate unavailable"}
        </span>
      ) : null}
    </>
  );
}
