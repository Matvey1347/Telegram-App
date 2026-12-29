import { currencyLabel, moneyLabel } from "@/lib/features/finance/currency-label";
import { CurrencyAmountInput } from "@/components/ui/currency-amount-input";
import { useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import type { TelegramAdSale } from "@telegram-system/shared";
import { FormField, Input } from "@/components/ui/primitives";
import { SwitchInput } from "@/components/ui/buttons";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { SegmentedControl as Chips } from "@/components/ui/v2/primitives";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { useOptionalI18n } from "@/providers/i18n-provider";
import type { DealPricing } from "@/lib/features/growth/telegram-ad-sales-api";
import { payLeadsSummary } from "./pay-leads-model";
import { useUiText } from "@/i18n/ui-text";

type Draft = { kind: "LEADS" | "PLACEMENT"; price: string; count: string; paymentLater?: boolean };

export function pricingDraft(sale: TelegramAdSale): Draft {
  return {
    kind: sale.dealKind ?? "PLACEMENT",
    price: sale.leadUnitPrice ?? "",
    count: String(sale.leadCount ?? ""),
    paymentLater: Number(sale.totalAgreedAmount) === 0 && !(sale.payments ?? []).some(p => p.status !== "VOIDED") ? true : undefined,
  };
}

/**
 * While the deal is a leads deal, keeps an empty (or still auto-filled) price per lead
 * equal to the price the current client paid last time. A reply for a previous client
 * or currency is dropped, and a price the user typed is never replaced.
 */
export function useRememberedLeadPrice<D extends { kind: string; price: string }>(options: {
  draft: D;
  setDraft: Dispatch<SetStateAction<D>>;
  advertiserId: string | null | undefined;
  currency: string;
  load?: (advertiserId: string, currency: string) => Promise<{ unitPrice: string | null }>;
}) {
  const { draft, setDraft, advertiserId, currency, load } = options;
  const kind = draft.kind;
  const latest = useRef(draft);
  const loader = useRef(load);
  useEffect(() => {
    latest.current = draft;
    loader.current = load;
  });
  const canLoad = Boolean(load);
  const autoFilled = useRef<string | null>(null);
  useEffect(() => {
    if (kind !== "LEADS" || !advertiserId || !canLoad) return;
    const price = latest.current.price.trim();
    if (price !== "" && price !== autoFilled.current) return;
    let current = true;
    loader.current!(advertiserId, currency)
      .then((remembered) => {
        if (!current) return;
        setDraft((d) => {
          const typed = d.price.trim() !== "" && d.price !== autoFilled.current;
          if (d.kind !== "LEADS" || typed) return d;
          autoFilled.current = remembered.unitPrice;
          return { ...d, price: remembered.unitPrice ?? "" };
        });
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [kind, advertiserId, currency, canLoad, setDraft]);
}

export function useDealPricing(sale: TelegramAdSale, draft: Draft) {
  const tx = useUiText();
  const i18n = useOptionalI18n();
  const summary = payLeadsSummary(draft.price, { [sale.id]: draft.count });
  const price = Number(draft.price.replace(",", "."));
  const leads = draft.kind === "LEADS";
  const changed = draft.kind !== (sale.dealKind ?? "PLACEMENT") || draft.paymentLater !== pricingDraft(sale).paymentLater ||
    (leads && (price !== Number(sale.leadUnitPrice ?? 0) || Number(draft.count) !== (sale.leadCount ?? 0)));
  const deferredSummary = payLeadsSummary(draft.price, { [sale.id]: draft.count.trim() || "1" });
  const invalid = changed && leads && (draft.paymentLater
    ? Boolean((draft.price.trim() || draft.count.trim()) && deferredSummary.invalid) : summary.invalid);
  const expectedAmount = Number(sale.totalAgreedAmount);
  const pricing: DealPricing | undefined = !changed || invalid ? undefined : leads
    ? draft.paymentLater
      ? { dealKind: "LEADS", paymentLater: true, ...(draft.price.trim() ? { unitPrice: price } : {}), ...(draft.count.trim() ? { count: summary.quantity } : {}), expectedAmount }
      : { dealKind: "LEADS", unitPrice: price, count: summary.quantity, expectedAmount }
    : { dealKind: "PLACEMENT", expectedAmount };
  const payments = (sale.payments ?? []).filter(p => p.status !== "VOIDED");
  // Money in another currency cannot be compared with the price, so the balance is not shown.
  const received = payments.some(p => p.currency !== sale.settlementCurrency) ? 0 : payments
    .reduce((sum, p) => sum + Math.round(Number(p.amount) * 100), 0) / 100;
  return {
    pricing, leads,
    received: leads && !summary.invalid ? received : 0,
    total: leads && !draft.paymentLater && !summary.invalid ? summary.total : null,
    error: invalid ? i18n?.t("adSale.invalidPricing") ?? tx("Enter a positive price and whole lead count.") : "",
    conflict: i18n?.t("adSale.separatePricing") ?? tx("Save payment or placement price edits separately."),
  };
}

type FieldProps = { draft: Draft; onChange: (draft: Draft) => void; disabled: boolean };

/** Compact «Placement / Leads» switch for the very top of the deal modal. */
export function DealKindSwitch({ draft, onChange, disabled }: FieldProps) {
  const tx = useUiText();
  const i18n = useOptionalI18n();
  const Control = useIsV2() ? Chips : SegmentedControl;
  return (
    <Control
      ariaLabel={i18n?.t("adSale.dealKind") ?? tx("Deal type")}
      value={draft.kind}
      disabled={disabled}
      onChange={(kind) => onChange({ ...draft, kind })}
      options={[
        { value: "PLACEMENT", label: i18n?.t("adSale.placement") ?? tx("Placement") },
        { value: "LEADS", label: i18n?.t("adSale.leads") ?? tx("Leads") },
      ]}
    />
  );
}

/** Price per lead and lead count; replaces «Sale origin» while the deal is a leads deal. */
export function DealLeadFields({ draft, onChange, disabled, total, currency, received }: FieldProps & {
  total: string | null;
  currency: string;
  /** Money already received for the deal; repricing never changes it. */
  received: number;
}) {
  const tx = useUiText();
  const i18n = useOptionalI18n();
  const price = i18n?.t("adSale.pricePerLead") ?? tx("Price per lead");
  const count = i18n?.t("adSale.leadCount") ?? tx("Lead count");
  return (
    <div className="min-w-0 space-y-1 xl:col-span-2">
      {draft.paymentLater !== undefined && <label className="flex items-center justify-between gap-2 text-sm">
        {i18n?.t("newSale.leadPayLater") ?? tx("Paid later")}
        <SwitchInput role="switch" aria-label={i18n?.t("newSale.leadPayLater") ?? tx("Paid later")} checked={draft.paymentLater} disabled={disabled}
          onChange={event => onChange({ ...draft, paymentLater: event.target.checked })} />
      </label>}
      <div className="grid min-w-0 grid-cols-2 gap-3 [&>*]:min-w-0">
        <FormField label={`${price}${currency ? `, ${currencyLabel(currency)}` : ""}`}>
          <CurrencyAmountInput currency={currency} aria-label={price} inputMode="decimal" value={draft.price} disabled={disabled}
            onChange={(event) => onChange({ ...draft, price: event.target.value })} />
        </FormField>
        <FormField label={count}>
          <Input aria-label={count} inputMode="numeric" value={draft.count} disabled={disabled}
            onChange={(event) => onChange({ ...draft, count: event.target.value })} />
        </FormField>
      </div>
      <output className="block break-words text-right text-sm font-semibold tabular-nums text-neutral-100">
        {total ? moneyLabel(total, currency) : "—"}
      </output>
      {received > 0 && total && Number(total) !== received && (
        <p data-testid="lead-balance" className="break-words text-right text-sm text-amber-300">
          {Number(total) > received
            ? (i18n?.t("adSale.unpaidBalance", { received: moneyLabel(received, currency), outstanding: moneyLabel(Number(total) - received, currency) })
              ?? tx("Received {received}, not paid {left}", { received: moneyLabel(received, currency), left: moneyLabel(Number(total) - received, currency) }))
            : (i18n?.t("adSale.belowReceived") ?? tx("Less than already received: edit the payment first."))}
        </p>
      )}
    </div>
  );
}
