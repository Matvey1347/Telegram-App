"use client";

import { currencyLabel } from "@/lib/features/finance/currency-label";
import { forwardRef } from "react";
import { CurrencySelect } from "./currency-select";
import { FrameLabel, useFrameLabel, type FrameLabelProps } from "./field-frame";
import { Input } from "./text-fields";

type CurrencyAmountInputProps = React.InputHTMLAttributes<HTMLInputElement> & FrameLabelProps & {
  currency?: string | null;
  /** Lets the person choose the currency inside the field; without it the currency is only shown. */
  onCurrencyChange?: (currency: string) => void;
  currencies?: string[];
  currencyLabel?: string;
};

/** A monetary input whose currency is always visible without consuming form space. */
export const CurrencyAmountInput = forwardRef<HTMLInputElement, CurrencyAmountInputProps>(function CurrencyAmountInput(
  { currency, onCurrencyChange, currencies = [], currencyLabel: chooseLabel, className, frameLabel, ...props }, ref,
) {
  const label = useFrameLabel(frameLabel, props["aria-label"]);
  return (
    <div className="relative">
      <FrameLabel label={label} />
      <Input ref={ref} frameLabel={false} className={`${onCurrencyChange ? "pr-28" : "pr-14"} ${className ?? ""}`} {...props} />
      {onCurrencyChange ? (
        <div className="nx-amount-currency absolute inset-y-0 right-0 flex w-26 items-center [&_bdi]:hidden [&_button]:border-0 [&_button]:bg-transparent [&_button]:px-2">
          <CurrencySelect compact frameLabel={false} value={currency ?? ""} onChange={onCurrencyChange} currencies={currencies}
            ariaLabel={[chooseLabel, currencyLabel(currency)].filter(Boolean).join(": ")} disabled={props.disabled} />
        </div>
      ) : currency ? (
        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-slate-400">
          {currencyLabel(currency)}
        </span>
      ) : null}
    </div>
  );
});
