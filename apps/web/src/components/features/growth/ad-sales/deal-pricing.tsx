import type { TelegramAdSale } from "@telegram-system/shared";
import { FormField, Input } from "@/components/ui/primitives";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { useOptionalI18n } from "@/providers/i18n-provider";
import type { DealPricing } from "@/lib/features/growth/telegram-ad-sales-api";
import { payLeadsSummary } from "./pay-leads-model";

export function pricingDraft(sale: TelegramAdSale) {
  return {
    kind: sale.dealKind ?? "PLACEMENT",
    price: sale.leadUnitPrice ?? "",
    count: String(sale.leadCount ?? ""),
  };
}

type Draft = ReturnType<typeof pricingDraft>;

/** Fills an empty lead price with the one the client paid last time; typed input is never replaced. */
export function withRememberedLeadPrice(draft: Draft, remembered: { unitPrice: string | null } | null | undefined): Draft {
  if (draft.kind !== "LEADS" || draft.price.trim() !== "" || !remembered?.unitPrice) return draft;
  return { ...draft, price: remembered.unitPrice };
}

export function useDealPricing(sale: TelegramAdSale, draft: Draft) {
  const i18n = useOptionalI18n();
  const summary = payLeadsSummary(draft.price, { [sale.id]: draft.count });
  const price = Number(draft.price.replace(",", "."));
  const leads = draft.kind === "LEADS";
  const changed = draft.kind !== (sale.dealKind ?? "PLACEMENT") ||
    (leads && (price !== Number(sale.leadUnitPrice ?? 0) || Number(draft.count) !== (sale.leadCount ?? 0)));
  const invalid = changed && leads && summary.invalid;
  const expectedAmount = Number(sale.totalAgreedAmount);
  const pricing: DealPricing | undefined = !changed || invalid ? undefined : leads
    ? { dealKind: "LEADS", unitPrice: price, count: summary.quantity, expectedAmount }
    : { dealKind: "PLACEMENT", expectedAmount };
  const paid = (sale.payments ?? []).filter(p => p.status !== "VOIDED");
  const receiptChanges = pricing?.dealKind === "LEADS" && Number(summary.total) !== expectedAmount &&
    paid.length === 1 && Number(paid[0].amount) === expectedAmount;
  return {
    pricing, leads, receiptChanges,
    total: leads && !summary.invalid ? summary.total : null,
    error: invalid ? i18n?.t("adSale.invalidPricing") ?? "Enter a positive price and whole lead count." : "",
    conflict: i18n?.t("adSale.separatePricing") ?? "Save payment or placement price edits separately.",
  };
}

type FieldProps = { draft: Draft; onChange: (draft: Draft) => void; disabled: boolean };

/** Compact «Placement / Leads» switch for the very top of the deal modal. */
export function DealKindSwitch({ draft, onChange, disabled }: FieldProps) {
  const i18n = useOptionalI18n();
  return (
    <SegmentedControl
      ariaLabel={i18n?.t("adSale.dealKind") ?? "Deal type"}
      value={draft.kind}
      disabled={disabled}
      onChange={(kind) => onChange({ ...draft, kind })}
      options={[
        { value: "PLACEMENT", label: i18n?.t("adSale.placement") ?? "Placement" },
        { value: "LEADS", label: i18n?.t("adSale.leads") ?? "Leads" },
      ]}
    />
  );
}

/** Price per lead and lead count; replaces «Sale origin» while the deal is a leads deal. */
export function DealLeadFields({ draft, onChange, disabled, total, currency, receiptChanges }: FieldProps & {
  total: string | null;
  currency: string;
  receiptChanges: boolean;
}) {
  const i18n = useOptionalI18n();
  const price = i18n?.t("adSale.pricePerLead") ?? "Price per lead";
  const count = i18n?.t("adSale.leadCount") ?? "Lead count";
  return (
    <div className="min-w-0 space-y-1 xl:col-span-2">
      <div className="grid min-w-0 grid-cols-2 gap-3 [&>*]:min-w-0">
        <FormField label={`${price}${currency ? `, ${currency}` : ""}`}>
          <Input aria-label={price} inputMode="decimal" value={draft.price} disabled={disabled}
            onChange={(event) => onChange({ ...draft, price: event.target.value })} />
        </FormField>
        <FormField label={count}>
          <Input aria-label={count} inputMode="numeric" value={draft.count} disabled={disabled}
            onChange={(event) => onChange({ ...draft, count: event.target.value })} />
        </FormField>
      </div>
      <output className="block break-words text-right text-sm font-semibold tabular-nums text-neutral-100">
        {total ? `${total} ${currency}` : "—"}
      </output>
      {receiptChanges && <p className="text-sm text-amber-300" role="status">
        {i18n?.t("adSale.receiptChanges") ?? "Payment amount will change when you save."}
      </p>}
    </div>
  );
}
