"use client";

import { Check, Gift } from "lucide-react";
import { useCallback, type RefObject, type SetStateAction } from "react";
import { DateInput, TimeInput } from "@/components/ui/primitives";
import { CurrencyAmountInput } from "@/components/ui/currency-amount-input";
import { Button, Select } from "@/components/ui/v2/primitives";
import { StepChoice, StepField, StepFold, StepGroup, StepHint } from "@/components/ui/v2/step-parts";
import type { Account, TelegramChannel } from "@/lib/api";
import { accountDisplayName } from "@/lib/features/finance/account-display";
import { formatCompactMoney } from "@/lib/features/finance/money";
import { channelLocalDateKey } from "@/lib/features/growth/telegram-ad-sales";
import { useI18n } from "@/providers/i18n-provider";
import { AdSaleLeadFields, type AdSaleLeadPricing } from "../../ad-sale-lead-fields";
import { PlacementSettings } from "./placement-settings";
import { counted, dayLabel, type NewSale } from "./shared";

export function AccountField({ accounts, value, onChange }: { accounts: Account[]; value: string; onChange: (id: string) => void }) {
  const { t } = useI18n();
  return <StepField label={t("newSale.account")} plain>
    <Select aria-label={t("newSale.account")} value={value} onChange={event => onChange(event.target.value)}>
      {accounts.filter(account => account.isActive).map(account => <option key={account.id} value={account.id}
        data-icon-url={account.iconPresentation?.type === "image" ? account.iconPresentation.url : undefined}
        data-icon-emoji={account.iconPresentation?.type === "unicode" ? account.iconPresentation.value : undefined}
        data-icon-fallback={account.name}>{`${accountDisplayName(account)} (${account.currency})`}</option>)}
    </Select>
  </StepField>;
}

/** When the money really arrived; not related to the publication dates. */
export function PaidAtFields({ date, time, timezone, onDate, onTime }:
  { date: string; time: string; timezone?: string; onDate: (value: string) => void; onTime: (value: string) => void }) {
  const i18n = useI18n(), { t } = i18n;
  return <StepFold title={`${t("newSale.paidAt")}: ${date ? dayLabel(i18n, date, channelLocalDateKey(new Date(), timezone)) : "—"} ${time}`}>
    <div className="grid grid-cols-2 gap-2 [&>*]:min-w-0 [&_button]:min-h-11 [&_input]:min-h-11">
      <DateInput aria-label={t("adSale.paidDate")} value={date} onChange={event => onDate(event.target.value)} />
      <TimeInput aria-label={t("newSale.paidTime")} value={time} onChange={event => onTime(event.target.value)} />
    </div>
    <StepHint>{t("newSale.paidAtHint")}</StepHint>
  </StepFold>;
}

export function PriceStep({ sale, accounts, channels, timezone, onAccount, timeTouchedRef, onEdit }:
  { sale: NewSale; accounts: Account[]; channels: TelegramChannel[]; timezone: string; onAccount: (id: string) => void;
    timeTouchedRef: RefObject<boolean>; onEdit: () => void }) {
  const i18n = useI18n(), { t } = i18n;
  const { externalSale, financeSkipped, networkPricing, quotePreview, paymentCurrency: currency } = sale;
  const money = (value: number) => formatCompactMoney(value, currency);
  const ready = quotePreview.hasResolvedQuote;
  const total = networkPricing.mode === "per-placement" ? networkPricing.allocatedTotal.toFixed(2) : networkPricing.totalPrice;
  const recommended = networkPricing.recommendedTotal;
  const setTotal = (value: string) => { onEdit(); networkPricing.setTotalPrice(value); };
  const amount = externalSale
    ? <StepField label={t("newSale.received")} big>
      <CurrencyAmountInput currency={currency} aria-label={t("newSale.received")} inputMode="decimal" value={sale.externalAmount}
        onChange={event => sale.setExternalAmount(event.target.value)} />
    </StepField>
    : <StepField label={t("newSale.total")} big hint={!ready ? quotePreview.errors.length ? undefined : t("newSale.quoting")
      : t("newSale.byPriceList", { placements: counted(i18n, "placements", sale.placements.length), total: money(recommended) })}>
      <CurrencyAmountInput currency={currency} aria-label={t("newSale.total")} inputMode="decimal" value={total} disabled={!ready}
        onChange={event => setTotal(event.target.value)} />
    </StepField>;
  const paid = <>
    <AccountField accounts={accounts} value={sale.accountId} onChange={onAccount} />
    <PaidAtFields date={sale.paymentDate} time={sale.paymentTime} timezone={timezone}
      onDate={value => { onEdit(); sale.setPaymentDate(value); }} onTime={value => { onEdit(); sale.setPaymentTime(value); }} />
  </>;
  if (externalSale) return <>{amount}{paid}</>;
  return <>
    {!financeSkipped && amount}
    {!financeSkipped && ready && recommended > 0 && Math.round(Number(total) * 100) !== Math.round(recommended * 100) &&
      <Button variant="secondary" className="mb-3 w-full" onClick={() => setTotal(String(Number(recommended.toFixed(2))))}>
        {t("newSale.usePriceList", { total: money(recommended) })}</Button>}
    {!financeSkipped && quotePreview.errors[0] && <p role="alert" className="mb-3 text-sm text-rose-300">{quotePreview.errors[0]}</p>}
    <StepGroup title={t("newSale.moneyArrived")}>
      <StepChoice label={t("newSale.moneyArrived")} value={financeSkipped ? "free" : "paid"} onChange={value => { onEdit(); sale.setFinanceSkipped(value === "free"); }}
        options={[{ value: "paid", title: t("newSale.paid"), caption: t("newSale.paidHint"), Icon: Check, tone: "green" },
          { value: "free", title: t("newSale.free"), caption: t("newSale.freeHint"), Icon: Gift }]} />
    </StepGroup>
    {!financeSkipped && paid}
    {!financeSkipped && <PlacementSettings sale={sale} channels={channels} prices timeTouchedRef={timeTouchedRef} onEdit={onEdit} />}
  </>;
}

export function LeadStep({ sale, load }: { sale: NewSale; load?: (advertiserId: string, currency: string) => Promise<{ unitPrice: string | null }> }) {
  const { t } = useI18n();
  const { setLeadPricing, paymentCurrency: currency } = sale;
  // The price keeps the currency it was given in: channels in another one must not reinterpret the number.
  const setPricing = useCallback((change: SetStateAction<AdSaleLeadPricing>) => setLeadPricing(previous => {
    const next = typeof change === "function" ? change(previous) : change;
    return { ...next, currency: !next.price.trim() ? "" : next.price === previous.price ? previous.currency : currency };
  }), [setLeadPricing, currency]);
  return <>
    <AdSaleLeadFields leads pricing={sale.leadPricing} setPricing={setPricing} advertiserId={sale.selectedAdvertiserId}
      currency={currency} load={load} disabled={false} />
    <StepHint>{t("newSale.leadHint")}</StepHint>
  </>;
}
