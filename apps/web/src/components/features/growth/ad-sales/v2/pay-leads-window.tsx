"use client";

import { Users } from "lucide-react";
import Link from "@/components/navigation/link";
import { useId, useState } from "react";
import type { TelegramAdSaleListItem } from "@telegram-system/shared";
import { CurrencyAmountInput } from "@/components/ui/currency-amount-input";
import { ModalDraftPicker } from "@/components/ui/modal-draft-picker";
import { ExitDialog } from "@/components/ui/v2/exit-dialog";
import { Button, Modal } from "@/components/ui/v2/primitives";
import { StepAvatar, StepField, StepGroup, StepHint, StepRefusal } from "@/components/ui/v2/step-parts";
import { currencyLabel, moneyLabel } from "@/lib/features/finance/currency-label";
import { channelLocalDateKey } from "@/lib/features/growth/telegram-ad-sales";
import { useI18n } from "@/providers/i18n-provider";
import { adSaleClientLabel, advertiserAvatarUrl } from "../ad-sales-sales-tab";
import { usePayLeads } from "../use-pay-leads";
import { AccountField, PaidAtFields } from "./new-sale/price-step";
import { dayLabel } from "./new-sale/shared";
import { channelName } from "@/lib/channel-name";

const paidBefore = (sale: TelegramAdSaleListItem) => Number(sale.totalPaidAmount || 0) > 0;

/** «Оплатили заявки»: tick the deals, give one price and the account; the request is the classic one. */
export function PayLeadsWindow({ channels, onClose }: { channels: { id: string; title: string }[]; onClose: () => void }) {
  const i18n = useI18n(), { t } = i18n;
  const pay = usePayLeads(onClose);
  const [exiting, setExiting] = useState(false), paidAtErrorId = useId();
  const { form, patch, setCount, currency, deals, summary, drafts } = pay;
  const choosingDraft = drafts.pendingDrafts.length > 0;
  const dirty = !choosingDraft && (form.unitPrice.trim() !== "" || Object.values(form.counts).some(count => count.trim() !== ""));

  const row = (sale: TelegramAdSaleListItem) => {
    const name = adSaleClientLabel(sale), count = form.counts[sale.id] ?? "", on = count.trim() !== "";
    // Money for a deal that was already paid is a top-up: the server adds it on top, it closes no debt.
    const first = sale.placements?.[0], agreed = paidBefore(sale) ? 0 : sale.leadCount ?? 0;
    const caption = [
      [...new Set(sale.placements?.map(item => channelName(channels.find(channel => channel.id === item.telegramChannelId)?.title)).filter(Boolean))].join(", "),
      first?.scheduledAt && dayLabel(i18n, channelLocalDateKey(first.scheduledAt, first.timezone), channelLocalDateKey(new Date(), first.timezone)),
      sale.leadCount ? t("newSale.pay.agreed", { count: sale.leadCount }) : "",
    ].filter(Boolean).join(", ");
    return <div key={sale.id} className="flex min-h-16 items-center gap-3 border-b border-neutral-800 py-2.5 last:border-0">
      <button type="button" role="checkbox" aria-checked={on} aria-label={name} className="nx-line flex min-h-11 min-w-0 flex-1 items-center gap-3 text-left"
        onClick={() => setCount(sale.id, on ? "" : String(agreed || 1))}>
        <span aria-hidden className="nx-mark" data-mark="checkbox" data-on={on || undefined} />
        <StepAvatar name={name} url={advertiserAvatarUrl(sale)} />
        <span className="min-w-0 flex-1 wrap-anywhere">
          <span className="block text-[15px] font-[600]">{name}</span>
          {caption && <span className="block text-[13px] text-neutral-500">{caption}</span>}
        </span>
      </button>
      <input className="nx-qty" inputMode="numeric" placeholder="0" value={count} aria-label={`${t("adSale.leads")}: ${name}`}
        onChange={event => setCount(sale.id, event.target.value)} />
    </div>;
  };
  const unpaid = deals.filter(sale => !paidBefore(sale)), paid = deals.filter(paidBefore);
  const state = pay.failed ? t("adSale.paymentError") : pay.loading ? t("common.loading")
    : !pay.active.length ? t("adSale.noAccount") : !deals.length ? t("adSale.noLeads", { currency: currencyLabel(currency, i18n.locale) }) : "";

  return <>
    <Modal open stableHeight loading={pay.pending} title={t("adSale.payLeads")} onClose={() => dirty ? setExiting(true) : onClose()}
      footer={!choosingDraft && <Button className="w-full" loading={pay.pending} disabled={pay.disabled} onClick={() => void pay.submit()}>
        {t("newSale.pay.submit")}</Button>}>
      {choosingDraft ? <div className="[&_button]:min-h-11 [&_button]:min-w-11">
        <ModalDraftPicker ru={i18n.locale === "ru"} drafts={drafts.pendingDrafts} onContinue={drafts.continueDraft} onDelete={drafts.deleteDraft} onCreateNew={drafts.createNewDraft} />
      </div> : <>
        <div className="mb-3"><StepHint>{t("newSale.pay.note")}</StepHint></div>
        <StepField label={t("adSale.pricePerLead")} big>
          <CurrencyAmountInput currency={currencyLabel(currency, i18n.locale)} inputMode="decimal" aria-label={t("adSale.pricePerLead")} value={form.unitPrice}
            onChange={event => patch({ unitPrice: event.target.value })} />
        </StepField>
        {state && <p role={pay.failed ? "alert" : "status"} className="my-4 text-[15px] text-neutral-500">{state}</p>}
        {unpaid.length > 0 && <StepGroup title={t("newSale.pay.unpaid")}>{unpaid.map(row)}</StepGroup>}
        {paid.length > 0 && <StepGroup title={t("newSale.pay.paid")} hint={t("newSale.pay.paidHint")}>{paid.map(row)}</StepGroup>}
        <StepGroup title={t("newSale.pay.where")}>
          <AccountField accounts={pay.active} value={pay.accountId} onChange={accountId => patch({ accountId })} />
          <StepRefusal value={pay.paidAt ? null : paidAtErrorId}><PaidAtFields invalid={!pay.paidAt} date={form.paidDate} time={form.paidTime}
            onDate={paidDate => patch({ paidDate })} onTime={paidTime => patch({ paidTime })} /></StepRefusal>
          {!pay.paidAt && <p id={paidAtErrorId} role="alert" className="mt-1.5 text-sm text-rose-300">{t("adSale.paidTimeInvalid")}</p>}
        </StepGroup>
        <p className="flex justify-between gap-3 text-[17px] font-[640]" data-testid="pay-leads-total">
          <span>{t("newSale.pay.total")}</span><span className="text-right tabular-nums">{moneyLabel(summary.total, currency, i18n.locale)}</span></p>
        <Link href="/ad-sales" onClick={onClose} className="nx-btn mt-4 w-full" data-variant="secondary"><Users size={18} aria-hidden />{t("newSale.pay.crm")}</Link>
      </>}
    </Modal>
    <ExitDialog open={exiting} onSave={onClose} onStay={() => setExiting(false)}
      onDiscard={() => { drafts.clearCurrentDraft(); onClose(); }} />
  </>;
}
