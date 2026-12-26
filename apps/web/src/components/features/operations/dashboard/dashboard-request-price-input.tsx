"use client";
import { currencyLabel } from "@/lib/features/finance/currency-label";
import { useState } from "react";
import type { DashboardRequestPrice } from "@telegram-system/shared";
import { Button, FormField } from "@/components/ui/primitives";
import { CurrencyAmountInput } from "@/components/ui/currency-amount-input";
import { useOptionalI18n } from "@/providers/i18n-provider";
export function DashboardRequestPriceInput({
  price,
  currency,
  enabled,
  save,
}: {
  price?: DashboardRequestPrice | null;
  currency: string;
  enabled?: boolean;
  save: (price: DashboardRequestPrice) => Promise<DashboardRequestPrice>;
}) {
  const ru = useOptionalI18n()?.locale === "ru";
  const [draft, setDraft] = useState<string | null>(null);
  const [state, setState] = useState<"saving" | "saved" | "error" | null>(null);
  const actualCurrency = price?.currency ?? currency;
  const raw = draft ?? (price ? String(price.amount) : "");
  const amount = Number(raw.replace(",", "."));
  const valid = /^\d+(?:[.,]\d{0,6})?$/.test(raw) && amount <= 999_999_999;
  if (!enabled && !price) return null;
  return (
    <div className="flex flex-wrap items-end gap-2">
      <FormField
        label={`${ru ? "Сохранённая цена заявки" : "Saved cost per request"} (${currencyLabel(actualCurrency)})`}
      >
        <CurrencyAmountInput
          currency={actualCurrency}
          value={raw}
          inputMode="decimal"
          readOnly={!enabled}
          disabled={state === "saving"}
          onChange={(e) => {
            setDraft(e.target.value);
            setState(null);
          }}
        />
      </FormField>
      {enabled && (
        <Button
          disabled={!valid || amount === price?.amount || state === "saving"}
          onClick={async () => {
            setState("saving");
            try {
              await save({ amount, currency: actualCurrency });
              setDraft(null);
              setState("saved");
            } catch {
              setState("error");
            }
          }}
        >
          {ru ? "Сохранить" : "Save"}
        </Button>
      )}
      {state === "error" && (
        <span role="alert" className="text-sm text-rose-300">
          {ru ? "Не удалось сохранить" : "Could not save"}
        </span>
      )}
      {state === "saved" && (
        <span role="status" className="text-sm text-emerald-300">
          {ru ? "Сохранено" : "Saved"}
        </span>
      )}
    </div>
  );
}
