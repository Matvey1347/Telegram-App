"use client";

import { Users } from "lucide-react";
import Link from "@/components/navigation/link";
import { useId, useState } from "react";
import type { TelegramAdSaleListItem } from "@telegram-system/shared";
import { CurrencyAmountInput } from "@/components/ui/currency-amount-input";
import { ModalDraftPicker } from "@/components/ui/modal-draft-picker";
import { ExitDialog } from "@/components/ui/v2/exit-dialog";
import { Button, Modal, SegmentedControl, Select } from "@/components/ui/v2/primitives";
import { StepAvatar, StepField, StepFold, StepGroup, StepHint, StepRefusal, StepRow } from "@/components/ui/v2/step-parts";
import { channelName } from "@/lib/channel-name";
import { currencyLabel, moneyLabel } from "@/lib/features/finance/currency-label";
import { channelLocalDateKey } from "@/lib/features/growth/telegram-ad-sales";
import { useI18n } from "@/providers/i18n-provider";
import { useUiText } from "@/i18n/ui-text";
import { adSaleClientLabel } from "../ad-sales-sales-tab";
import { agreedLine, MAX_PAID_DEALS, paidBefore } from "../pay-client-leads-model";
import { usePayClientLeads } from "../use-pay-client-leads";
import { AccountField, PaidAtFields } from "./new-sale/price-step";
import { counted, dayLabel } from "./new-sale/shared";

type PayChannel = { id: string; title: string; photoUrl?: string | null };

/** «Оплатили заявки»: a client, their unpaid leads deals, price × count of each or one amount, the account. */
export function PayLeadsWindow({ channels, onClose }: { channels: PayChannel[]; onClose: () => void }) {
  const i18n = useI18n(), { t } = i18n;
  const tx = useUiText();
  const pay = usePayClientLeads(onClose);
  const [exiting, setExiting] = useState(false), paidAtErrorId = useId();
  const { form, patch, setLine, currency, client, deals, unpaid, summary, shown, drafts } = pay;
  const choosingDraft = drafts.pendingDrafts.length > 0, unit = currencyLabel(currency);
  const money = (value: number | string) => moneyLabel(value, currency, i18n.locale);

  const about = (sale: TelegramAdSaleListItem) => {
    const ids = new Set(sale.placements?.map(item => item.telegramChannelId)), own = channels.filter(channel => ids.has(channel.id));
    const first = sale.placements?.[0], name = own.map(channel => channelName(channel.title)).join(", ") || sale.title || adSaleClientLabel(sale, tx);
    const day = first?.scheduledAt ? dayLabel(i18n, channelLocalDateKey(first.scheduledAt, first.timezone), channelLocalDateKey(new Date(), first.timezone)) : "";
    return { name, day, label: [name, day].filter(Boolean).join(", "), avatar: <StepAvatar channel name={name} url={own[0]?.photoUrl} /> };
  };
  const row = (sale: TelegramAdSaleListItem) => {
    const { name, day, label, avatar } = about(sale), price = Number(sale.leadUnitPrice || 0), on = Boolean(form.lines[sale.id]);
    const caption = [day, sale.leadCount && `${t("adSale.leads")}: ${sale.leadCount}`,
      paidBefore(sale) && t("newSale.pay.received", { total: money(sale.totalPaidAmount ?? 0) })].filter(Boolean).join(" · ");
    return <StepRow key={sale.id} mark="checkbox" checked={on} aria-label={label} avatar={avatar} caption={caption}
      // The price stands in the first line: an expensive channel is seen without opening the deal.
      title={<span className="flex flex-wrap justify-between gap-x-3"><span className="min-w-0">{name}</span>
        {price > 0 && <span className="tabular-nums">{t("newSale.pay.perLead", { price: money(price) })}</span>}</span>}
      onClick={() => setLine(sale.id, on ? null : agreedLine(sale))} />;
  };
  const amountOf = (sale: TelegramAdSaleListItem) => {
    const { name, day, label } = about(sale), line = form.lines[sale.id], amount = summary.amounts[sale.id];
    return <div key={sale.id} className="border-b border-neutral-800 py-2.5 last:border-0">
      <p className="flex justify-between gap-3 text-[15px]"><span className="min-w-0 wrap-anywhere">{name}{day && <small className="text-neutral-500"> {day}</small>}</span>
        <span className="shrink-0 font-[600] tabular-nums">{amount === undefined ? "—" : money(amount)}</span></p>
      {form.mode === "count" && <div className="grid grid-cols-2 gap-x-2">
        <StepField label={t("adSale.pricePerLead")}><CurrencyAmountInput currency={currency} inputMode="decimal" aria-label={`${t("adSale.pricePerLead")}: ${label}`}
          value={line.price} onChange={event => setLine(sale.id, { ...line, price: event.target.value })} /></StepField>
        <StepField label={t("adSale.leadCount")}><input inputMode="numeric" aria-label={`${t("adSale.leadCount")}: ${label}`}
          value={line.count} onChange={event => setLine(sale.id, { ...line, count: event.target.value })} /></StepField>
      </div>}
    </div>;
  };
  const paid = deals.filter(paidBefore), chosen = summary.chosen;
  const state = pay.failed ? t("adSale.paymentError") : pay.loading ? t("common.loading") : !pay.clients.length ? t("newSale.pay.noDeals") : "";

  if (!choosingDraft && !pay.dirty && !pay.failed && !pay.loading && !pay.clients.length) {
    return <Modal open title={t("adSale.payLeads")} onClose={onClose}>
      <p role="status" className="py-6 text-center text-[15px] text-neutral-500">{t("newSale.pay.noDeals")}</p>
    </Modal>;
  }

  return <>
    <Modal open stableHeight loading={pay.pending} title={t("adSale.payLeads")} onClose={() => !choosingDraft && pay.dirty ? setExiting(true) : onClose()}
      footer={!choosingDraft && <Button className="w-full" loading={pay.pending} disabled={pay.disabled} onClick={() => void pay.submit()}>
        {t("newSale.pay.submit")}</Button>}>
      {choosingDraft ? <div className="[&_button]:min-h-11 [&_button]:min-w-11">
        <ModalDraftPicker ru={i18n.locale === "ru"} drafts={drafts.pendingDrafts} onContinue={drafts.continueDraft} onDelete={drafts.deleteDraft} onCreateNew={drafts.createNewDraft} />
      </div> : <>
        {state ? <p role={pay.failed ? "alert" : "status"} className="my-4 text-[15px] text-neutral-500">{state}</p>
          : <StepField label={t("newSale.pay.client")} plain>
            <Select aria-label={t("newSale.pay.client")} value={client?.key ?? ""} onChange={event => pay.chooseClient(event.target.value)}>
              <option value="" hidden>{t("newSale.pay.chooseClient")}</option>
              {pay.clients.map(item => <option key={item.key} value={item.key} data-icon-url={item.photo ?? undefined} data-icon-fallback={item.name}
                data-option-meta={item.unpaid ? counted(i18n, "deals", item.unpaid) : t("newSale.pay.allPaid")}>{item.name}</option>)}
            </Select>
          </StepField>}
        {client && <>
          {pay.currencies.length > 1 && <div className="mb-3"><SegmentedControl ariaLabel={t("newSale.pay.currency")} value={currency}
            options={pay.currencies.map(value => ({ value, label: currencyLabel(value) }))}
            onChange={value => patch({ currency: value, lines: {}, total: "" })} /></div>}
          {unpaid.length > 0 && <StepGroup title={t("newSale.pay.unpaidDeals")}>
            {unpaid.length > 1 && <Button variant="secondary" className="mb-1 w-full" onClick={pay.toggleAll}>{t(pay.allChosen ? "newSale.pay.clearAll" : "newSale.pay.selectAll")}</Button>}
            {unpaid.map(row)}</StepGroup>}
          {paid.length > 0 && <StepFold title={`${t("newSale.pay.paid")}: ${paid.length}`}>{paid.map(row)}<StepHint>{t("newSale.pay.paidHint")}</StepHint></StepFold>}
          {(pay.changed || pay.refused) && <p role="alert" className="my-3 text-sm text-rose-300">{t(pay.changed ? "newSale.pay.changed" : "newSale.pay.refused")}</p>}
          {chosen.length > MAX_PAID_DEALS && <p role="alert" className="my-3 text-sm text-rose-300">{t("newSale.pay.tooMany", { count: MAX_PAID_DEALS })}</p>}
          {chosen.length > 0 && <StepGroup title={t("newSale.pay.mode")}>
            <div className="mb-3"><SegmentedControl ariaLabel={t("newSale.pay.mode")} value={form.mode} onChange={mode => patch({ mode })}
              options={[{ value: "count", label: t("newSale.pay.byCount") }, { value: "total", label: t("newSale.pay.byTotal") }]} /></div>
            {form.mode === "total" && <StepField label={t("newSale.pay.totalAmount")} big hint={chosen.length > 1 ? t("newSale.pay.split") : undefined}>
              <CurrencyAmountInput currency={currency} inputMode="decimal" aria-label={t("newSale.pay.totalAmount")} value={form.total}
                onChange={event => patch({ total: event.target.value })} /></StepField>}
            {(form.mode === "count" || chosen.length > 1) && chosen.map(amountOf)}
          </StepGroup>}
          {chosen.length > 0 && <StepGroup title={t("newSale.pay.where")}>
            {pay.accounts.length ? <AccountField accounts={pay.accounts} value={pay.accountId} onChange={accountId => patch({ accountId })} />
              : <p role="alert" className="my-3 text-sm text-rose-300">{t("newSale.pay.noAccount", { currency: unit })}</p>}
            <StepRefusal value={pay.paidAt ? null : paidAtErrorId}><PaidAtFields invalid={!pay.paidAt} date={shown.date} time={shown.time}
              onDate={date => patch({ paidAt: { ...shown, date } })} onTime={time => patch({ paidAt: { ...shown, time } })} /></StepRefusal>
            {!pay.paidAt && <p id={paidAtErrorId} role="alert" className="mt-1.5 text-sm text-rose-300">{t("adSale.paidTimeInvalid")}</p>}
          </StepGroup>}
          <p className="flex justify-between gap-3 text-[17px] font-[640]" data-testid="pay-leads-total">
            <span>{t("newSale.pay.total")}</span><span className="text-right tabular-nums">{money(summary.totalCents / 100)}</span></p>
        </>}
        <Link href="/ad-sales" onClick={onClose} className="nx-btn mt-4 w-full" data-variant="secondary"><Users size={18} aria-hidden />{t("newSale.pay.crm")}</Link>
      </>}
    </Modal>
    <ExitDialog open={exiting} onSave={onClose} onStay={() => setExiting(false)}
      onDiscard={() => { drafts.clearCurrentDraft(); onClose(); }} />
  </>;
}
