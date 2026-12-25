"use client";

import type { DisplayMoney } from "@telegram-system/shared";
import { Fragment } from "react";
import { moneyLabel } from "@/lib/features/finance/currency-label";
import { formatCompactMoney, formatFinanceAmount, formatMoney, toDisplayMoney } from "@/lib/features/finance/money";
import { useFinanceDisplay } from "@/providers/finance-display-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";

/** `locale` writes the sum in that language («200 грн»); without it the currency stays a code. */
export function DisplayMoneyAmount({ money, compact = true, trimZeroCents, locale }: { money: DisplayMoney; compact?: boolean; trimZeroCents?: boolean; locale?: string }) {
  const i18n = useOptionalI18n();
  const shown = toDisplayMoney(money.amount, money.currency, useFinanceDisplay().rates);
  return (
    <>
      {compact
        ? locale ? moneyLabel(shown.amount, shown.currency, locale) : formatCompactMoney(shown.amount, shown.currency)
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

export function DisplayMoneyAmounts({ amounts, compact = true, locale }: { amounts: DisplayMoney[]; compact?: boolean; locale?: string }) {
  return amounts.map((money, index) => (
    <Fragment key={money.currency}>
      {index > 0 ? " + " : null}
      <DisplayMoneyAmount money={money} compact={compact} locale={locale} />
    </Fragment>
  ));
}
