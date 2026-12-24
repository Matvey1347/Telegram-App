import { useCallback, useMemo, type SetStateAction } from "react";
import { DealLeadFields, useRememberedLeadPrice } from "./deal-pricing";
import { payLeadsSummary } from "./pay-leads-model";

export type AdSaleLeadPricing = { price: string; count: string; /** v2: the currency the price was given in. */ currency?: string };

/**
 * Planned price per lead and lead count in the new-deal window (leads mode only).
 * The price is prefilled with the client's last price, refreshed when the client or
 * currency changes, and never replaces a price the user typed.
 */
export function AdSaleLeadFields({
  leads,
  pricing,
  setPricing,
  advertiserId,
  currency,
  load,
  disabled,
}: {
  leads: boolean;
  pricing: AdSaleLeadPricing;
  setPricing: (next: SetStateAction<AdSaleLeadPricing>) => void;
  advertiserId: string | null | undefined;
  currency: string;
  load?: (advertiserId: string, currency: string) => Promise<{ unitPrice: string | null }>;
  disabled: boolean;
}) {
  const draft = useMemo(
    () => ({ kind: leads ? ("LEADS" as const) : ("PLACEMENT" as const), ...pricing }),
    [leads, pricing],
  );
  const setDraft = useCallback(
    (update: SetStateAction<typeof draft>) =>
      setPricing((previous) => {
        const next = typeof update === "function" ? update({ kind: "LEADS" as const, ...previous }) : update;
        return { price: next.price, count: next.count };
      }),
    [setPricing],
  );
  useRememberedLeadPrice({ draft, setDraft, advertiserId, currency, load });
  if (!leads) return null;
  const summary = payLeadsSummary(pricing.price, { lead: pricing.count });
  return (
    <div className="min-w-0 md:col-span-3">
      <DealLeadFields
        draft={draft}
        onChange={(next) => setPricing({ price: next.price, count: next.count })}
        disabled={disabled}
        total={summary.invalid ? null : summary.total}
        currency={currency}
        received={0}
      />
    </div>
  );
}
