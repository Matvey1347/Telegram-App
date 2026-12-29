"use client";

import { byCurrencyUse, currencyPresentation, currencySearchText } from "@telegram-system/shared";
import { currencyLabel } from "@/lib/features/finance/currency-label";
import { CustomSelect } from "./custom-select";

export function CurrencySelect({
  value,
  onChange,
  currencies,
  disabled,
  ariaLabel,
  nameLocale,
  emptyLabel,
  placeholder,
  compact,
  frameLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  currencies: string[];
  disabled?: boolean;
  ariaLabel?: string;
  nameLocale?: string;
  emptyLabel?: string;
  placeholder?: string;
  /** Inside a money field: short names and a menu wider than its button. */
  compact?: boolean;
  frameLabel?: string | false;
}) {
  const options = Array.from(
    new Set([value, ...currencies].filter(Boolean)),
  ).sort(byCurrencyUse);

  const names = nameLocale ? new Intl.DisplayNames(nameLocale, { type: "currency" }) : null;

  return (
    <CustomSelect
      value={value.toUpperCase()}
      onChange={(next) => onChange(next.toUpperCase())}
      disabled={disabled}
      ariaLabel={ariaLabel}
      frameLabel={frameLabel}
      emptyLabel={emptyLabel}
      placeholder={placeholder}
      className={compact ? "w-full" : undefined}
      fitMenuContent={compact}
      searchable={options.length > 5}
      options={options.map((currency) => {
        const presentation = currencyPresentation(currency);
        return {
          value: presentation.code,
          label: compact ? currencyLabel(presentation.code) : names?.of(presentation.code) ?? presentation.code,
          meta: presentation.symbol,
          iconEmoji: presentation.flag,
          keywords: currencySearchText(presentation.code),
        };
      })}
    />
  );
}
