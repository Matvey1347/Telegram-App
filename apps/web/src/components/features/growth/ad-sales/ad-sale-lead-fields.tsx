import { useCallback, useMemo, type SetStateAction } from "react";
import { DealLeadFields, useRememberedLeadPrice } from "./deal-pricing";
import { payLeadsSummary } from "./pay-leads-model";

export type AdSaleLeadPricing = { price: string; count: string; /** The currency the price was given in; empty in drafts saved before it was recorded. */ currency?: string; source?: "channel" | "manual"; sourceAdvertiserId?: string | null };

type LeadFieldsInput = {
  leads: boolean;
  pricing: AdSaleLeadPricing;
  setPricing: (next: SetStateAction<AdSaleLeadPricing>) => void;
  advertiserId: string | null | undefined;
  currency: string;
  load?: (advertiserId: string, currency: string) => Promise<{ unitPrice: string | null }>;
};

/**
 * Planned price per lead and lead count in the new-deal window (leads mode only).
 * The price is prefilled with the client's last price, refreshed when the client or
 * currency changes, and never replaces a price the user typed.
 */
export function useAdSaleLeadFields({ leads, pricing, setPricing, advertiserId, currency, load }: LeadFieldsInput) {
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
  const summary = payLeadsSummary(pricing.price, { lead: pricing.count });
  const change = (next: { price: string; count: string }) => setPricing({ price: next.price, count: next.count,
    currency: !next.price.trim() ? "" : next.price === pricing.price ? pricing.currency : currency });
  return { draft, change, total: summary.invalid ? null : summary.total };
}

export function AdSaleLeadFields({ disabled, ...input }: LeadFieldsInput & { disabled: boolean }) {
  const { draft, change, total } = useAdSaleLeadFields(input), { leads, currency } = input;
  if (!leads) return null;
  return (
    <div className="min-w-0 md:col-span-3">
      <DealLeadFields
        draft={draft}
        onChange={change}
        disabled={disabled}
        total={total}
        currency={currency}
        received={0}
      />
    </div>
  );
}
