"use client";

import Link from "@/components/navigation/link";
import { Trash2 } from "lucide-react";
import { CrmClientField } from "@/components/features/growth/crm/crm-client-field";
import { MemberSelect } from "@/components/features/workspace/member-select";
import { DisplayMoneyAmounts } from "@/components/ui/display-money-amount";
import { CustomSelect, FormField } from "@/components/ui/primitives";
import { Button } from "@/components/ui/v2/primitives";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { AdSaleDealPlacementActions } from "../ad-sale-deal-placement-actions";
import { adSaleOriginOptions } from "../ad-sale-origin";
import { AdSalePostMetrics } from "../ad-sale-post-metrics";
import type { DealOverviewProps } from "../ad-sales-deal-overview";
import { SaveFooter } from "../ad-sales-sale-detail-editors";
import { DealFinanceTransaction } from "../deal-finance-transaction";
import { DealPlacements, useDeletePublications } from "../deal-placements";

/** The deal card of the v2 design: the same fields and handlers as DealOverview, rare actions folded. */
export function DealOverviewV2(props: DealOverviewProps) {
  const { sale } = props;
  const i18n = useOptionalI18n();
  const publications = useDeletePublications(sale, props.onAction);
  const value = props.pricingTotal
    ? [{ amount: props.pricingTotal, currency: sale.settlementCurrency }]
    : sale.displayAgreedByCurrency ?? [sale.displayAgreedAmount ?? { amount: sale.totalAgreedAmount ?? "0", currency: sale.settlementCurrency }];
  return (
    <div className="min-w-0 space-y-5">
      <header>
        <p className="text-[32px] font-bold tabular-nums"><DisplayMoneyAmounts amounts={value} /></p>
        <AdSalePostMetrics sale={sale} />
        {sale.externalChannelOwner && <p className="text-sm text-neutral-500">External channels · {sale.externalChannelOwner}</p>}
      </header>
      <section className="space-y-3">
        <h4 className="text-[17px] font-[640]">{sale.externalChannelOwner ? "External sale" : "Placements"}</h4>
        <DealPlacements sale={sale} drafts={props.drafts} channels={props.channels}
          productsByChannelId={props.productsByChannelId} onPlacement={props.onPlacement} />
      </section>
      <DealFinanceTransaction
        sale={sale}
        payments={props.payments}
        accounts={props.accounts}
        open={props.paymentOpen}
        onToggle={props.onTogglePayment}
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
      <section className="space-y-3">
        {props.kindSwitch}
        <CrmClientField
          contact={props.buyerContact}
          selectedAdvertiserId={props.selectedAdvertiserId}
          selectedClient={props.selectedClient}
          onContactChange={props.onBuyerContact}
          onTelegramChange={() => undefined}
          onSelect={props.onSelectAdvertiser}
          onSearchAdvertisers={props.onSearchAdvertisers ?? (async () => [])}
        />
        {props.leadFields}
      </section>
      <details className="rounded-2xl border border-neutral-800 px-4">
        <summary className="flex min-h-11 cursor-pointer items-center font-[640]">More actions</summary>
        <div className="space-y-3 pb-4">
          {!sale.externalChannelOwner && <AdSaleDealPlacementActions
            key={sale.id}
            sale={sale}
            productsByChannelId={props.productsByChannelId}
            saving={props.saving}
            onApplyAll={props.onApplyAll}
            drafts={props.drafts}
            onSharedPost={props.onSharedPost}
            onOperatorAction={props.onAction}
          />}
          {!props.leadFields && <FormField label="Sale origin">
            <CustomSelect value={props.origin} options={adSaleOriginOptions}
              onChange={(value) => props.onOrigin(value as DealOverviewProps["origin"])} />
          </FormField>}
          <FormField label="Sold by">
            <MemberSelect value={props.sellerMemberId} onChange={props.onSellerMember} />
          </FormField>
          {sale.placements.length > 0 && (
            <Link href={`/ad-sales/campaigns/${encodeURIComponent(sale.id)}`} prefetch={false} target="_blank" rel="noopener"
              className="flex min-h-11 items-center text-sm font-medium text-sky-300">
              {i18n?.t("adTracking.title") ?? "Campaign tracking"}
            </Link>
          )}
          {publications.remove && (
            <Button variant="danger" disabled={props.saving || publications.deleting} onClick={() => void publications.remove?.()}>
              <Trash2 size={16} aria-hidden="true" />
              {publications.deleting ? "Deleting…" : "Delete publications"}
            </Button>
          )}
        </div>
      </details>
      <SaveFooter error={props.error} saving={props.saving} onSave={props.onSave} deletingPublications={publications.deleting} />
    </div>
  );
}
