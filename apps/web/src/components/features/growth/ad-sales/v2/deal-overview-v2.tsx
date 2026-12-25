"use client";

import { useRef, useState } from "react";
import Link from "@/components/navigation/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ChevronRight, Trash2 } from "lucide-react";
import { CrmClientField } from "@/components/features/growth/crm/crm-client-field";
import { MemberSelect } from "@/components/features/workspace/member-select";
import { DisplayMoneyAmounts } from "@/components/ui/display-money-amount";
import { NativeMoney } from "@/components/ui/native-money";
import { CustomSelect, FormField } from "@/components/ui/primitives";
import { Button } from "@/components/ui/v2/primitives";
import { workspaceMembersApi } from "@/lib/api";
import { memberKeys } from "@/lib/query-keys";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { AdSaleDealPlacementActions } from "../ad-sale-deal-placement-actions";
import { useDealText } from "../../use-deal-text";
import { dealOriginOptions } from "../ad-sale-origin";
import { adSaleClientLabel } from "../ad-sales-sales-tab";
import { AdSalePostMetrics } from "../ad-sale-post-metrics";
import type { DealOverviewProps } from "../ad-sales-deal-overview";
import { SaveFooter } from "../ad-sales-sale-detail-editors";
import { DealFinanceTransaction, owesMore } from "../deal-finance-transaction";
import { DealPlacements, useDeletePublications } from "../deal-placements";
import { PaymentStatus } from "./payment-status";
import { channelName } from "@/lib/channel-name";

/** The deal card of the v2 design: the same fields and handlers as DealOverview, rare actions folded. */
export function DealOverviewV2(props: DealOverviewProps) {
  const { sale } = props;
  const i18n = useOptionalI18n();
  const { t } = useDealText();
  const origins = dealOriginOptions(t);
  const publications = useDeletePublications(sale, props.onAction);
  const ru = i18n?.locale === "ru";
  const [editing, setEditing] = useState(false);
  const [addingPayment, setAddingPayment] = useState(false);
  const payments = useRef<HTMLDivElement>(null);
  // A sale is a list item with richer relations; the list helpers read only the shared fields.
  const listed = sale as unknown as Parameters<typeof adSaleClientLabel>[0];
  // The head and the client row show what Save will write: the draft, not the stored deal.
  const picked = props.pickedAdvertiser?.id === props.selectedAdvertiserId ? props.pickedAdvertiser : null;
  const client = (() => {
    const id = props.selectedAdvertiserId;
    if (id && id === sale.advertiserId) return props.selectedClient?.displayName || adSaleClientLabel(listed);
    if (id && picked) return picked.displayName || picked.telegramUsername || props.buyerContact;
    const typed = props.buyerContact.trim().replace(/^@+/, "");
    return typed || (sale.advertiserId ? (ru ? "Клиент не выбран" : "No client") : adSaleClientLabel(listed));
  })();
  const members = useQuery({ queryKey: memberKeys.membersSelect(), queryFn: () => workspaceMembersApi.select() });
  const storedSeller = sale.sellerMemberId ?? sale.assignedMemberId ?? "";
  const seller = props.sellerMemberId === storedSeller
    ? sale.sellerMember?.name ?? sale.assignedMember?.name
    : members.data?.find((member) => member.id === props.sellerMemberId)?.user.name ?? (ru ? "без продавца" : "Unassigned");
  const received = Number(sale.totalPaidAmount || 0);
  const outstanding = Number(sale.outstandingAmount || 0);
  const owed = !sale.financeSkipped && !props.freeDeal && sale.status !== "CANCELLED" && outstanding > 0;
  const chosen = origins.find((option) => option.value === props.origin);
  const origin = chosen && (chosen.meta ? `${chosen.label} (${chosen.meta})` : chosen.label);
  const addsReceipt = Boolean(props.onCreatePayment) && owesMore(sale, props.freeDeal);
  const recordPayment = () => {
    setAddingPayment(addsReceipt);
    if (!props.paymentOpen) props.onTogglePayment();
    payments.current?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
  };
  const value = props.pricingTotal
    ? [{ amount: props.pricingTotal, currency: sale.settlementCurrency }]
    : sale.displayAgreedByCurrency ?? [sale.displayAgreedAmount ?? { amount: sale.totalAgreedAmount ?? "0", currency: sale.settlementCurrency }];
  return (
    <div className="min-w-0 space-y-5">
      {editing && <div className="space-y-4">
        <Button variant="secondary" onClick={() => setEditing(false)}>
          <ArrowLeft size={18} aria-hidden="true" />{ru ? "К сделке" : "Back to the deal"}
        </Button>
        {props.kindSwitch}
        <CrmClientField
          contact={props.buyerContact}
          selectedAdvertiserId={props.selectedAdvertiserId}
          selectedClient={picked ?? props.selectedClient}
          onContactChange={props.onBuyerContact}
          onTelegramChange={() => undefined}
          onSelect={props.onSelectAdvertiser}
          onSearchAdvertisers={props.onSearchAdvertisers ?? (async () => [])}
        />
        {props.leadFields ?? <FormField label={t("dealCard.origin.title")}>
          <CustomSelect value={props.origin} options={origins}
            onChange={(value) => props.onOrigin(value as DealOverviewProps["origin"])} />
        </FormField>}
        <FormField label={t("dealCard.seller")}>
          <MemberSelect unassignedLabel={t("dealCard.noSeller")} value={props.sellerMemberId} onChange={props.onSellerMember} />
        </FormField>
      </div>}
      {/* Hidden, not unmounted: the payment form keeps its typed draft. */}
      <div hidden={editing} className="space-y-5">
        <header className="space-y-1 text-center">
          <h3 className="text-[17px] font-[640] [overflow-wrap:anywhere]">{client}</h3>
          <p className="text-[32px] font-bold tabular-nums"><DisplayMoneyAmounts amounts={value} /></p>
          <PaymentStatus sale={listed} ru={ru} />
          {owed && received > 0 && <p className="text-sm text-neutral-500">
            {ru ? "пришло " : "received "}<NativeMoney amount={sale.totalPaidAmount} currency={sale.settlementCurrency} displayMode="code" />
            {ru ? ", осталось " : ", left "}<NativeMoney amount={sale.outstandingAmount} currency={sale.settlementCurrency} displayMode="code" />
          </p>}
          <AdSalePostMetrics className="justify-center" sale={sale} />
          {sale.externalChannelOwner && <p className="text-sm text-neutral-500">{ru ? "Чужие каналы" : "External channels"} · {sale.externalChannelOwner}</p>}
        </header>
        {owed && <Button className="w-full" onClick={recordPayment}>
          {received > 0 && !addsReceipt ? (ru ? "Изменить оплату" : "Edit payment") : ru ? "Записать оплату" : "Record payment"}
        </Button>}
        <section className="space-y-3">
          <h4 className="text-[17px] font-[640]">{sale.externalChannelOwner ? (ru ? "Реклама в чужом канале" : "External sale") : ru ? "Размещения" : "Placements"}</h4>
          <DealPlacements ru={ru} sale={sale} drafts={props.drafts} channels={props.channels}
            productsByChannelId={props.productsByChannelId} onPlacement={props.onPlacement} />
        </section>
        <div ref={payments}>
          <DealFinanceTransaction
            sale={sale}
            payments={props.payments}
            accounts={props.accounts}
            open={props.paymentOpen}
            onToggle={props.onTogglePayment}
            adding={addingPayment}
            onAdding={setAddingPayment}
            hideAdd
            onPayment={props.onPayment}
            onCreatePayment={props.onCreatePayment}
            onChangeCurrency={props.onChangeCurrency}
            onDeletePayment={props.onDeletePayment}
            freeDeal={props.freeDeal}
            refundsPaidDeal={props.refundsPaidDeal}
            onFreeDeal={props.onFreeDeal}
            paymentTimezone={props.paymentTimezone}
            channelTitles={new Map(Array.from(props.channels, ([id, channel]) => [id, channelName(channel.title)]))}
          />
        </div>
        <button type="button" onClick={() => setEditing(true)}
          className="flex min-h-14 w-full items-center gap-3 rounded-2xl border border-neutral-800 px-4 text-left">
          <span className="min-w-0 flex-1">
            <span className="block font-[640] [overflow-wrap:anywhere]">{ru ? "Клиент" : "Client"}: {client}</span>
            <span className="block text-sm text-neutral-500">
              {[props.leadFields ? (ru ? "заявки" : "leads") : origin, seller].filter(Boolean).join(" · ")}
            </span>
          </span>
          <ChevronRight size={18} aria-hidden="true" />
        </button>
        <details className="rounded-2xl border border-neutral-800 px-4">
          <summary className="flex min-h-11 cursor-pointer items-center font-[640]">{ru ? "Ещё действия" : "More actions"}</summary>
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
            <Button variant="secondary" onClick={() => setEditing(true)}>{ru ? "Изменить сделку" : "Edit deal"}</Button>
            {sale.placements.length > 0 && (
              <Link href={`/ad-sales/campaigns/${encodeURIComponent(sale.id)}`} prefetch={false} target="_blank" rel="noopener"
                className="flex min-h-11 items-center text-sm font-medium text-sky-300">
                {i18n?.t("adTracking.title") ?? "Campaign tracking"}
              </Link>
            )}
            {publications.remove && (
              <Button variant="danger" disabled={props.saving || publications.deleting} onClick={() => void publications.remove?.()}>
                <Trash2 size={16} aria-hidden="true" />
                {publications.deleting ? (ru ? "Удаляем…" : "Deleting…") : ru ? "Удалить публикации" : "Delete publications"}
              </Button>
            )}
          </div>
        </details>
      </div>
      <SaveFooter error={props.error} saving={props.saving} onSave={props.onSave} deletingPublications={publications.deleting} />
    </div>
  );
}
