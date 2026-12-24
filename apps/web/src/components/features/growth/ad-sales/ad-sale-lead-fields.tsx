import { useCallback, useMemo, type SetStateAction } from "react";
import { DealLeadFields, useRememberedLeadPrice } from "./deal-pricing";
import { payLeadsSummary } from "./pay-leads-model";

export type AdSaleLeadPricing = { price: string; count: string; /** The currency the price was given in; empty in drafts saved before it was recorded. */ currency?: string };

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
        const current = { kind: "LEADS" as const, ...previous };
        const next = typeof update === "function" ? update(current) : update;
        // A remembered price is loaded for this very currency, even when the number stays the same.
        return next === current ? previous : { price: next.price, count: next.count, currency: next.price.trim() ? currency : "" };
      }),
    [setPricing, currency],
  );
  useRememberedLeadPrice({ draft, setDraft, advertiserId, currency, load });
  if (!leads) return null;
  const summary = payLeadsSummary(pricing.price, { lead: pricing.count });
  return (
    <div className="min-w-0 md:col-span-3">
      <DealLeadFields
        draft={draft}
        onChange={(next) => setPricing({ price: next.price, count: next.count,
          currency: !next.price.trim() ? "" : next.price === pricing.price ? pricing.currency : currency })}
        disabled={disabled}
        total={summary.invalid ? null : summary.total}
        currency={currency}
        received={0}
      />
    </div>
  );
}
