"use client";

import { useState } from "react";
import Link from "@/components/navigation/link";
import type { TelegramAdProduct, TelegramAdSale } from "@telegram-system/shared";
import { MemberSelect } from "@/components/features/workspace/member-select";
import { CrmClientField } from "@/components/features/growth/crm/crm-client-field";
import { dealOriginOptions } from "./ad-sale-origin";
import type { SaleActionKey } from "./sale-status-actions";
import { CustomSelect, FormField, Skeleton } from "@/components/ui/primitives";
import type { Account, TelegramChannel } from "@/lib/api";
import { AdSalePostMetrics } from "./ad-sale-post-metrics";
import { AdSaleDealPlacementActions } from "./ad-sale-deal-placement-actions";
import type { AdSaleApplyAllChanges } from "./ad-sale-deal-placement-actions";
import type { RegisterPaymentPayload } from "./register-payment-form";
import { DealFinanceTransaction, type DealCurrencyChange } from "./deal-finance-transaction";
import { DisplayMoneyAmounts } from "@/components/ui/display-money-amount";
import { SaveFooter, type PaymentDraft, type PlacementDraft } from "./ad-sales-sale-detail-editors";
import { DealPlacements, useDeletePublications } from "./deal-placements";
import type { ExpectedAccount } from "./deal-expected-account";
import { allowedOverview } from "./allowed-overview";
import { useDealAccess } from "./v2/use-deal-access";
import { useDealText } from "../use-deal-text";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { useUiText } from "@/i18n/ui-text";
import { WorkspaceJobProgress } from "@/components/ui/workspace-job-progress";
import { plannedLeadsAmount } from "./pay-leads-model";

export function DealDetailsSkeleton() {
  const tx = useUiText();
  return (
    <div aria-label={tx("Loading deal")} className="space-y-5">
      <section className="grid gap-3 rounded-xl border border-neutral-800 bg-neutral-950/45 p-4 xl:grid-cols-3 xl:items-end">
        {Array.from({ length: 3 }, (_, index) => (
          <div key={index} className="space-y-2">
            <Skeleton className="h-4 w-20" />
            <Skeleton className="h-11 w-full rounded-lg" />
          </div>
        ))}
        <div className="flex gap-2">
          <Skeleton className="h-11 w-24 rounded-lg" />
          <Skeleton className="h-11 w-20 rounded-lg" />
        </div>
      </section>
      <section>
        <div className="mb-3 flex items-end justify-between">
          <div className="space-y-2">
            <Skeleton className="h-5 w-28" />
            <Skeleton className="h-4 w-64" />
          </div>
          <div className="space-y-2 text-right">
            <Skeleton className="ml-auto h-4 w-20" />
            <Skeleton className="h-4 w-32" />
          </div>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded-xl border border-neutral-800 bg-neutral-950 p-4">
            <div className="flex justify-between gap-3">
              <div className="flex flex-1 items-start gap-2">
                <Skeleton className="h-8 w-8 shrink-0 rounded-full" />
                <div className="w-full space-y-2">
                  <Skeleton className="h-5 w-48 max-w-full" />
                  <Skeleton className="h-4 w-64 max-w-full" />
                  <Skeleton className="h-4 w-40 max-w-full" />
                </div>
              </div>
              <Skeleton className="h-10 w-10 rounded-lg" />
            </div>
            <div className="mt-4 flex justify-between border-t border-neutral-800 pt-3">
              <div className="space-y-2">
                <Skeleton className="h-4 w-56" />
                <Skeleton className="h-4 w-36" />
              </div>
              <Skeleton className="h-5 w-20" />
            </div>
          </div>
        </div>
      </section>
      <section className="flex items-center justify-between rounded-xl border border-neutral-800 bg-neutral-950/45 p-4">
        <div className="flex items-center gap-3">
          <Skeleton className="h-6 w-6 rounded" />
          <div className="space-y-2">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-4 w-24" />
          </div>
        </div>
        <Skeleton className="h-10 w-10 rounded-lg" />
      </section>
      <div className="flex justify-end border-t border-neutral-800 pt-4">
        <Skeleton className="h-10 w-32 rounded-lg" />
      </div>
    </div>
  );
}

export type DealOverviewProps = {
  sale: TelegramAdSale;
  /** The unfinished job of the deal, also while the shown deal is an older one with unsaved changes. */
  activeJob?: TelegramAdSale["activeJob"];
  origin: TelegramAdSale["origin"];
  sellerMemberId: string;
  buyerContact: string;
  kindSwitch: React.ReactNode;
  /** Price and count fields of a leads deal; null for a placement deal (then «Sale origin» shows). */
  leadFields: React.ReactNode;
  pricingTotal: string | null;
  /** The typed price per lead and lead count, while the deal is a leads deal. */
  leadDraft?: { price: string; count: string };
  freeDeal?: boolean;
  refundsPaidDeal?: boolean;
  onFreeDeal?: (free: boolean) => void;
  /** Where the money of an unpaid deal is expected; absent when there is nothing to expect. */
  expectedAccount?: ExpectedAccount;
  selectedAdvertiserId: string | null;
  /** The client was chosen, typed or cleared here and waits for «Save». */
  clientChanged?: boolean;
  selectedClient: { id: string; displayName: string; telegramUsername?: string | null; photoUrl?: string | null } | null;
  onSearchAdvertisers?: (query: string) => Promise<import("@telegram-system/shared").TelegramAdvertiser[]>;
  channels: Map<string, TelegramChannel>;
  payments: PaymentDraft[];
  accounts: Account[];
  paymentOpen: boolean;
  paymentTimezone?: string;
  onOrigin: (v: TelegramAdSale["origin"]) => void;
  onSellerMember: (v: string) => void;
  onBuyerContact: (v: string) => void;
  onSelectAdvertiser: (advertiser: import("@telegram-system/shared").TelegramAdvertiser | null) => void;
  onPlacement: (v: string) => void;
  productsByChannelId: Record<string, TelegramAdProduct[]>;
  onApplyAll: (changes: AdSaleApplyAllChanges) => void;
  drafts: PlacementDraft[];
  onSharedPost?: () => void;
  onTogglePayment: () => void;
  onCreatePayment?: (payload: RegisterPaymentPayload) => Promise<void>;
  /** Opens «Leads paid», where all owed leads of a client are paid at once. */
  onPayLeads?: () => void;
  onDeleteSale?: () => Promise<void>;
  onChangeCurrency?: (payload: DealCurrencyChange) => Promise<void>;
  onPayment: (id: string, patch: Partial<PaymentDraft>) => void;
  onDeletePayment?: (id: string) => void;
  onAction: (a: SaleActionKey, placement?: TelegramAdSale["placements"][number]) => Promise<void>;
  onSave: () => Promise<boolean | void>;
  saving: boolean;
  error: string;
};

export function DealOverview(given: DealOverviewProps) {
  const access = useDealAccess(given.sale);
  const props = allowedOverview(given, access);
  // Without the payment right only the «free» choice of a deal that has no payments is left in the block.
  const opensFinance = access.pay || (access.edit && Boolean(props.onFreeDeal) && !props.payments.length);
  const tx = useUiText();
  const deal = useDealText();
  const dealValue = props.sale.displayAgreedAmount ?? {
    amount: props.sale.totalAgreedAmount ?? "0",
    currency: props.sale.settlementCurrency,
  };
  const planned = !props.pricingTotal && plannedLeadsAmount({ ...props.sale,
    ...(props.leadDraft ? { leadUnitPrice: props.leadDraft.price, leadCount: Number(props.leadDraft.count) || null } : {}) });
  const i18n = useOptionalI18n();
  const publications = useDeletePublications(props.sale, props.onAction);
  const [addingPayment, setAddingPayment] = useState(false);
  return (
    <div className="min-w-0 space-y-5">
      {props.activeJob && <WorkspaceJobProgress summary={props.activeJob} />}
      <section className="min-w-0 space-y-4 rounded-xl border border-neutral-800 bg-neutral-950/45 p-3 sm:p-4">
        {access.edit && <div>{props.kindSwitch}</div>}
        <fieldset disabled={!access.edit} className="grid min-w-0 grid-cols-1 gap-3 xl:grid-cols-3 xl:items-end">
          <CrmClientField
            contact={props.buyerContact}
            selectedAdvertiserId={props.selectedAdvertiserId}
            selectedClient={props.selectedClient}
            onContactChange={props.onBuyerContact}
            onTelegramChange={() => undefined}
            onSelect={props.onSelectAdvertiser}
            onSearchAdvertisers={props.onSearchAdvertisers ?? (async () => [])}
          />
          {props.leadFields ? <fieldset disabled={!access.pay} className="contents">{props.leadFields}</fieldset> : <FormField label={tx("Sale origin")}>
            <CustomSelect
              value={props.origin}
              onChange={(v) => props.onOrigin(v as TelegramAdSale["origin"])}
              options={dealOriginOptions(deal.t)}
            />
          </FormField>}
          <FormField label={tx("Sold by")}>
            <MemberSelect
              value={props.sellerMemberId}
              onChange={props.onSellerMember}
            />
          </FormField>
        </fieldset>
        {props.sale.externalChannelOwner && (
          <p className="text-sm text-neutral-300">{tx("External channels ·")}{" "}{props.sale.externalChannelOwner}</p>
        )}
        {access.edit && !props.sale.externalChannelOwner && <AdSaleDealPlacementActions
          key={props.sale.id}
          sale={props.sale}
          productsByChannelId={props.productsByChannelId}
          saving={props.saving}
          onApplyAll={props.onApplyAll}
          drafts={props.drafts}
          onSharedPost={props.onSharedPost} onOperatorAction={props.onAction}
        />}
      </section>
      <section>
        <div className="mb-3 mt-4 flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h4 className="font-semibold text-white">{props.sale.externalChannelOwner ? tx("External sale") : tx("Placements")}</h4>
            {access.edit && !props.sale.externalChannelOwner && <p className="text-sm text-neutral-500">
              {tx("Choose the placement you want to edit.")}
            </p>}
            {props.sale.placements.length > 0 && (
              <Link href={`/ad-sales/campaigns/${encodeURIComponent(props.sale.id)}`} prefetch={false} target="_blank" rel="noopener" className="inline-flex min-h-10 items-center text-sm font-medium text-sky-300 hover:underline">
                {i18n?.t("adTracking.title") ?? tx("Campaign tracking")}
              </Link>
            )}
          </div>
          <div className="text-left sm:text-right">
            <span className="block text-[10px] font-medium uppercase tracking-wider text-neutral-600">
              {tx("Deal value")}
            </span>
            <span className="mt-0.5 block text-sm font-medium text-neutral-300">
              {planned ? <>{deal.t("dealCard.estimate")}: <DisplayMoneyAmounts amounts={[{ amount: planned, currency: props.sale.settlementCurrency }]} /></>
                : !props.pricingTotal && props.sale.dealKind === "LEADS" && props.sale.leadCount == null && !Number(props.sale.totalAgreedAmount) && !Number(props.sale.totalPaidAmount)
                ? deal.t("dealCard.noSum")
                : <DisplayMoneyAmounts amounts={props.pricingTotal ? [{ amount: props.pricingTotal, currency: props.sale.settlementCurrency }] : props.sale.displayAgreedByCurrency ?? [dealValue]} />}
            </span>
            <AdSalePostMetrics className="mt-1 justify-end" sale={props.sale} />
          </div>
        </div>
        <DealPlacements sale={props.sale} drafts={props.drafts} channels={props.channels}
          productsByChannelId={props.productsByChannelId} onPlacement={access.edit ? props.onPlacement : undefined} />
      </section>
      <DealFinanceTransaction
        sale={props.sale}
        payments={props.payments}
        accounts={props.accounts}
        open={props.paymentOpen}
        onToggle={opensFinance ? props.onTogglePayment : undefined}
        adding={addingPayment}
        onAdding={setAddingPayment}
        onPayment={props.onPayment}
        onCreatePayment={props.onCreatePayment}
        onChangeCurrency={props.onChangeCurrency}
        onDeletePayment={props.onDeletePayment}
        freeDeal={props.freeDeal}
        refundsPaidDeal={props.refundsPaidDeal}
        onFreeDeal={props.onFreeDeal}
        expectedAccount={props.expectedAccount}
        paymentTimezone={props.paymentTimezone}
        channelTitles={new Map(Array.from(props.channels, ([id, channel]) => [id, channel.title]))}
      />
      {access.edit && <SaveFooter
        error={props.error}
        saving={props.saving}
        onSave={props.onSave}
        deletingPublications={publications.deleting}
        onDeletePublications={publications.remove}
      />}
    </div>
  );
}
