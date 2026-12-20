import type { TelegramAdSale } from "@telegram-system/shared";
import { Input } from "@/components/ui/primitives";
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

export function DealPricingFields({ draft, onChange, total, currency, disabled, receiptChanges }: {
  draft: Draft;
  onChange: (draft: Draft) => void;
  total: string | null;
  currency: string;
  disabled: boolean;
  receiptChanges: boolean;
}) {
  const i18n = useOptionalI18n();
  const price = i18n?.t("adSale.pricePerLead") ?? "Price per lead";
  const count = i18n?.t("adSale.leadCount") ?? "Lead count";
  return (
    <div className="min-w-0 space-y-3 [&_button]:min-h-10">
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
      {draft.kind === "LEADS" && (
        <div className="grid min-w-0 grid-cols-[1fr_auto_1fr] items-end gap-2 text-xs text-neutral-400 sm:grid-cols-[1fr_auto_1fr_1fr]">
          <label className="min-w-0">{price}
            <Input aria-label={price} inputMode="decimal" value={draft.price} className="mt-1 w-full min-w-0"
              onChange={(event) => onChange({ ...draft, price: event.target.value })} />
          </label>
          <span className="pb-3">×</span>
          <label className="min-w-0">{count}
            <Input aria-label={count} inputMode="numeric" value={draft.count} className="mt-1 w-full min-w-0"
              onChange={(event) => onChange({ ...draft, count: event.target.value })} />
          </label>
          <output className="col-span-full break-words text-right text-base font-semibold tabular-nums text-neutral-100 sm:col-span-1 sm:pb-2">
            {total ? `${total} ${currency}` : "—"}
          </output>
        </div>
      )}
      {receiptChanges && <p className="text-sm text-amber-300" role="status">
        {i18n?.t("adSale.receiptChanges") ?? "Payment amount will change when you save."}
      </p>}
    </div>
  );
}
