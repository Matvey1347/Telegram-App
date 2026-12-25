"use client";

import type { DisplayMoney } from "@telegram-system/shared";
import { Fragment } from "react";
import { formatCompactMoney, formatFinanceAmount, formatMoney, toDisplayMoney } from "@/lib/features/finance/money";
import { useFinanceDisplay } from "@/providers/finance-display-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";

export function DisplayMoneyAmount({ money, compact = true, trimZeroCents }: { money: DisplayMoney; compact?: boolean; trimZeroCents?: boolean }) {
  const i18n = useOptionalI18n();
  const shown = toDisplayMoney(money.amount, money.currency, useFinanceDisplay().rates);
  return (
    <>
      {compact
        ? formatCompactMoney(shown.amount, shown.currency)
        : shown.rateUnavailable
          ? formatMoney(shown.amount, shown.currency, "code")
          : formatFinanceAmount(shown.amount, shown.currency, undefined, trimZeroCents)}
      {money.rateUnavailable || shown.rateUnavailable ? (
        <span className="ml-1 text-[0.85em] text-neutral-400">
          {i18n?.t("common.exchangeRateUnavailable") ?? "Exchange rate unavailable"}
        </span>
      ) : null}
    </>
  );
}

export function DisplayMoneyAmounts({ amounts, compact = true }: { amounts: DisplayMoney[]; compact?: boolean }) {
  return amounts.map((money, index) => (
    <Fragment key={money.currency}>
      {index > 0 ? " + " : null}
      <DisplayMoneyAmount money={money} compact={compact} />
    </Fragment>
  ));
}
