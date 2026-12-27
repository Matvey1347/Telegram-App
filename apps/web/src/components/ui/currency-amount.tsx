"use client";

import type { ExchangeRate } from "@/lib/api";
import {
  amountInDisplayCurrency,
  displayCurrencyCode,
  formatFinanceAmount,
  formatMoney,
  toDisplayMoney,
} from "@/lib/features/finance/money";
import { useFinanceDisplay } from "@/providers/finance-display-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";

export function CurrencyAmount({
  amount,
  currency,
  className = "text-white",
  conversionClassName = "text-xs font-normal tracking-normal text-neutral-400",
  fallbackCurrency,
  rates,
  displayOnly = false,
  signDisplay,
}: {
  amount?: number | string | null;
  currency?: string | null;
  className?: string;
  conversionClassName?: string;
  fallbackCurrency?: string;
  rates?: ExchangeRate[];
  displayOnly?: boolean;
  signDisplay?: Intl.NumberFormatOptions["signDisplay"];
}) {
  const display = useFinanceDisplay();
  const locale = useOptionalI18n()?.locale;
  const source = currency?.toUpperCase();
  const native = source ? amountInDisplayCurrency(amount, source, source) : null;
  if (native === null || !source) return <span className={className}>—</span>;

  const rateList = display.rates ?? rates;
  const unavailable = locale === "ru" ? "Курс недоступен" : "Exchange rate unavailable";
  const shown = toDisplayMoney(native, source, rateList);
  const target = displayCurrencyCode(display.currency ?? fallbackCurrency);
  const showEquivalent = target && target !== shown.currency;
  const equivalent = showEquivalent
    ? amountInDisplayCurrency(native, source, target, rateList)
    : null;
  const nativeText = shown.rateUnavailable
    ? `${formatMoney(shown.amount, shown.currency, "code", locale)} · ${unavailable}`
    : formatFinanceAmount(shown.amount, shown.currency, signDisplay, locale);

  if (displayOnly && target) {
    const value = target === shown.currency ? shown.amount : equivalent;
    if (value === null && shown.rateUnavailable) {
      return <span className={className}>{nativeText}</span>;
    }
    return (
      <span className={className} title={value === null ? unavailable : undefined}>
        {value === null ? "—" : formatFinanceAmount(value, target, signDisplay, locale)}
      </span>
    );
  }

  return (
    <span className={className}>
      {nativeText}
      {showEquivalent ? (
        <span className={`block ${conversionClassName}`} title={equivalent === null ? unavailable : undefined}>
          {equivalent === null ? "—" : `≈ ${formatFinanceAmount(equivalent, target, signDisplay, locale)}`}
        </span>
      ) : null}
    </span>
  );
}
