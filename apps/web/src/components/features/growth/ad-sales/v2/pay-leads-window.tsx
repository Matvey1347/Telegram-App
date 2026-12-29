"use client";

import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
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
import { telegramChannelNetworksApi } from "@/lib/api";
import { networkKeys } from "@/lib/query-keys";
import { ALL_CHANNELS, exactNetwork } from "@/lib/features/telegram/exact-network";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { agreedLine, MAX_PAID_DEALS, paidBefore } from "../pay-client-leads-model";
import { usePayClientLeads } from "../use-pay-client-leads";
import { AccountField, PaidAtFields } from "./new-sale/price-step";
import { counted, dayLabel } from "./new-sale/shared";

type PayChannel = { id: string; title: string; photoUrl?: string | null };

/** «Оплатили заявки»: a client, their unpaid leads deals, price × count of each or one amount, the account. */
export function PayLeadsWindow({ channels, onClose }: { channels: PayChannel[]; onClose: () => void }) {
  const i18n = useI18n(), { t } = i18n;
  const pay = usePayClientLeads(onClose);
  const networks = useQuery({ queryKey: networkKeys.options(), queryFn: telegramChannelNetworksApi.listOptions, staleTime: 300_000 });
  const [exiting, setExiting] = useState(false), paidAtErrorId = useId();
  const { form, patch, setLine, currency, client, deals, unpaid, summary, shown, drafts } = pay;
  const choosingDraft = drafts.pendingDrafts.length > 0, unit = currencyLabel(currency);
  const money = (value: number | string) => moneyLabel(value, currency, i18n.locale);

  const about = (sale: TelegramAdSaleListItem) => {
    const ids = new Set(sale.placements?.map(item => item.telegramChannelId)), own = channels.filter(channel => ids.has(channel.id));
    const options = (networks.data ?? []).filter(item => item.id !== ALL_CHANNELS);
    const savedNetworks = new Set(sale.placements.map(item => item.telegramChannelNetworkId).filter(Boolean));
    const savedNetwork = savedNetworks.size === 1 && sale.placements.every(item => item.telegramChannelNetworkId === [...savedNetworks][0])
      ? options.find(item => item.id === [...savedNetworks][0]) : undefined;
    const network = savedNetwork ?? exactNetwork([...ids], channels.map(channel => channel.id), options);
    const first = sale.placements?.[0], name = network?.name ?? (own.length === 1 ? channelName(own[0].title) : `${i18n.locale === "ru" ? "Сделка" : "Deal"} ${sale.id.slice(-6)}`);
    const day = first?.scheduledAt ? dayLabel(i18n, channelLocalDateKey(first.scheduledAt, first.timezone), channelLocalDateKey(new Date(), first.timezone)) : "";
    return { name, day, label: [name, day, `#${sale.id.slice(-6)}`].filter(Boolean).join(", "), avatar: network?.iconPresentation ? <IconAvatar icon={network.iconPresentation} label={name} size="sm" bordered={false} decorative /> : <StepAvatar channel name={name} url={own.length === 1 ? own[0]?.photoUrl : null} /> };
  };
  const row = (sale: TelegramAdSaleListItem) => {
    const { name, day, label, avatar } = about(sale), on = Boolean(form.lines[sale.id]);
    const advertised = sale.advertisedChannels ?? [];
    const caption = <span className="grid gap-1"><span>{advertised.length ? advertised.map(channel => channel.title).join(", ") : i18n.locale === "ru" ? "канал не определён" : "Channel not identified"}</span><span>{[day, `#${sale.id.slice(-6)}`].filter(Boolean).join(" · ")}</span>
      {paidBefore(sale) && <span>{t("newSale.pay.received", { total: money(sale.totalPaidAmount ?? 0) })}</span>}</span>;
    return <StepRow key={sale.id} mark="checkbox" checked={on} aria-label={label} avatar={avatar} caption={caption}
      title={name}
      onClick={() => setLine(sale.id, on ? null : agreedLine(sale))} />;
  };
  const paid = deals.filter(paidBefore), chosen = summary.chosen;
  const state = pay.failed ? t("adSale.paymentError") : pay.loading ? t("common.loading") : !pay.clients.length ? t("newSale.pay.noDeals") : "";

  return <>
    <Modal open stableHeight={choosingDraft || pay.loading || pay.failed || pay.clients.length > 0} loading={pay.pending} title={t("adSale.payLeads")} onClose={() => !choosingDraft && pay.dirty ? setExiting(true) : onClose()}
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
          {form.legacy && <div role="alert" className="my-3 text-sm text-rose-300">
            <p>{i18n.locale === "ru" ? "Старый черновик содержал отдельные суммы. Проверьте прежнюю оплату, затем удалите черновик и создайте новый." : "This old draft used separate deal amounts. Check the previous payment, then delete the draft and start a new one."}</p>
            <p>{Object.entries(form.lines).map(([id, line]) => `${id}: ${line.price} × ${line.count}`).join("; ")}</p>
          </div>}
          {pay.currencies.length > 1 && <div className="mb-3"><SegmentedControl ariaLabel={t("newSale.pay.currency")} value={currency}
            options={pay.currencies.map(value => ({ value, label: currencyLabel(value) }))}
              onChange={value => patch({ currency: value, lines: {}, total: "", price: null, count: "" })} /></div>}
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
            {form.mode === "count" && <div className="grid grid-cols-2 gap-x-2">
              <StepField label={t("adSale.pricePerLead")}><CurrencyAmountInput currency={currency} inputMode="decimal" aria-label={t("adSale.pricePerLead")}
                value={pay.price} onChange={event => patch({ price: event.target.value })} /></StepField>
              <StepField label={t("adSale.leadCount")}><input inputMode="numeric" aria-label={t("adSale.leadCount")}
                value={form.count} onChange={event => patch({ count: event.target.value })} /></StepField>
            </div>}
            {form.mode === "count" && Number.isInteger(Number(form.count)) && Number(form.count) > 0 && Number(form.count) < chosen.length &&
              <p role="alert" className="my-2 text-sm text-rose-300">{i18n.locale === "ru" ? "Нужна хотя бы одна заявка на каждую выбранную сделку" : "At least one lead per selected deal is required"}</p>}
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
      </>}
    </Modal>
    <ExitDialog open={exiting} onSave={onClose} onStay={() => setExiting(false)}
      onDiscard={() => { drafts.clearCurrentDraft(); onClose(); }} />
  </>;
}
