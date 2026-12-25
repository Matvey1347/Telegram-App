"use client";

import { Check, Gift } from "lucide-react";
import { DateInput, TimeInput } from "@/components/ui/primitives";
import { CurrencyAmountInput } from "@/components/ui/currency-amount-input";
import { Button, Select } from "@/components/ui/v2/primitives";
import { StepChoice, StepField, StepFold, StepGroup, StepHint } from "@/components/ui/v2/step-parts";
import type { Account, TelegramChannel } from "@/lib/api";
import { accountDisplayName } from "@/lib/features/finance/account-display";
import { currencyLabel, moneyLabel } from "@/lib/features/finance/currency-label";
import { channelLocalDateKey } from "@/lib/features/growth/telegram-ad-sales";
import { useI18n } from "@/providers/i18n-provider";
import { useAdSaleLeadFields } from "../../ad-sale-lead-fields";
import { PlacementSettings } from "./placement-settings";
import { saleProblem } from "./sale-problems";
import { counted, dayLabel, isDate, quoteProblem, type NewSale } from "./shared";

export function AccountField({ accounts, value, invalid, onChange }: { accounts: Account[]; value: string; invalid?: boolean; onChange: (id: string) => void }) {
  const { t, locale } = useI18n();
  return <StepField label={t("newSale.account")} plain invalid={invalid}>
    <Select aria-label={t("newSale.account")} value={value} onChange={event => onChange(event.target.value)}>
      {accounts.filter(account => account.isActive).map(account => <option key={account.id} value={account.id}
        data-icon-url={account.iconPresentation?.type === "image" ? account.iconPresentation.url : undefined}
        data-icon-emoji={account.iconPresentation?.type === "unicode" ? account.iconPresentation.value : undefined}
        data-icon-fallback={account.name}>{`${accountDisplayName(account)} (${currencyLabel(account.currency, locale)})`}</option>)}
    </Select>
  </StepField>;
}

/** When the money really arrived; not related to the publication dates. */
export function PaidAtFields({ date, time, timezone, invalid, onDate, onTime }:
  { date: string; time: string; timezone?: string; invalid?: boolean; onDate: (value: string) => void; onTime: (value: string) => void }) {
  const i18n = useI18n(), { t } = i18n;
  return <StepFold invalid={invalid} title={`${t("newSale.paidAt")}: ${date ? dayLabel(i18n, date, channelLocalDateKey(new Date(), timezone)) : "—"} ${time}`}>
    <div className="grid grid-cols-2 gap-x-2">
      <StepField label={t("newSale.date")} plain invalid={invalid && !isDate(date)}><DateInput aria-label={t("adSale.paidDate")} value={date} onChange={event => onDate(event.target.value)} /></StepField>
      <StepField label={t("newSale.time")} invalid={invalid && isDate(date)}><TimeInput noIcon aria-label={t("newSale.paidTime")} value={time} onChange={event => onTime(event.target.value)} /></StepField>
    </div>
    <StepHint>{t("newSale.paidAtHint")}</StepHint>
  </StepFold>;
}

export function PriceStep({ sale, accounts, channels, timezone, onAccount, onEdit }:
  { sale: NewSale; accounts: Account[]; channels: TelegramChannel[]; timezone: string; onAccount: (id: string) => void; onEdit: () => void }) {
  const i18n = useI18n(), { t } = i18n;
  const { externalSale, financeSkipped, networkPricing, quotePreview, paymentCurrency: currency } = sale;
  const money = (value: number) => moneyLabel(value, currency, i18n.locale);
  const ready = quotePreview.hasResolvedQuote;
  const total = networkPricing.mode === "per-placement" ? networkPricing.allocatedTotal.toFixed(2) : networkPricing.totalPrice;
  const recommended = networkPricing.recommendedTotal;
  const problem = saleProblem(sale, "price"), wrongAccount = problem === "newSale.problem.account", wrongPaidAt = problem === "newSale.problem.paidAt";
  const wrongTotal = Boolean(problem) && problem !== "newSale.quoting" && !wrongAccount && !wrongPaidAt;
  const setTotal = (value: string) => { onEdit(); networkPricing.setTotalPrice(value); };
  const amount = externalSale
    ? <StepField label={t("newSale.received")} big invalid={wrongTotal}>
      <CurrencyAmountInput currency={currencyLabel(currency, i18n.locale)} aria-label={t("newSale.received")} inputMode="decimal" value={sale.externalAmount}
        onChange={event => sale.setExternalAmount(event.target.value)} />
    </StepField>
    : <StepField label={t("newSale.total")} big invalid={wrongTotal} hint={!ready ? quotePreview.errors.length ? undefined : t("newSale.quoting")
      : !(recommended > 0) ? t("newSale.noListPrice") : t("newSale.byPriceList", { placements: counted(i18n, "placements", sale.placements.length), total: money(recommended) })}>
      <CurrencyAmountInput currency={currencyLabel(currency, i18n.locale)} aria-label={t("newSale.total")} inputMode="decimal" value={total} disabled={!ready}
        onChange={event => setTotal(event.target.value)} />
    </StepField>;
  const paid = <>
    <AccountField accounts={accounts} value={sale.accountId} invalid={wrongAccount} onChange={onAccount} />
    <PaidAtFields date={sale.paymentDate} time={sale.paymentTime} timezone={timezone} invalid={wrongPaidAt}
      onDate={value => { onEdit(); sale.setPaymentDate(value); }} onTime={value => { onEdit(); sale.setPaymentTime(value); }} />
  </>;
  if (externalSale) return <>{amount}{paid}</>;
  return <>
    {!financeSkipped && amount}
    {!financeSkipped && ready && recommended > 0 && Math.round(Number(total) * 100) !== Math.round(recommended * 100) &&
      <Button variant="secondary" className="mb-3 w-full" onClick={() => setTotal(String(Number(recommended.toFixed(2))))}>
        {t("newSale.usePriceList", { total: money(recommended) })}</Button>}
    {!financeSkipped && quotePreview.errors[0] && <p role="alert" className="mb-3 text-sm text-rose-300">{quoteProblem(i18n, sale)}</p>}
    <StepGroup title={t("newSale.moneyArrived")}>
      <StepChoice label={t("newSale.moneyArrived")} value={financeSkipped ? "free" : "paid"} onChange={value => { onEdit(); sale.setFinanceSkipped(value === "free"); }}
        options={[{ value: "paid", title: t("newSale.paid"), caption: t("newSale.paidHint"), Icon: Check, tone: "green" },
          { value: "free", title: t("newSale.free"), caption: t("newSale.freeHint"), Icon: Gift }]} />
    </StepGroup>
    {!financeSkipped && paid}
    {!financeSkipped && <PlacementSettings sale={sale} channels={channels} prices onEdit={onEdit} />}
  </>;
}

export function LeadStep({ sale, load }: { sale: NewSale; load?: (advertiserId: string, currency: string) => Promise<{ unitPrice: string | null }> }) {
  const { t, locale } = useI18n(), currency = sale.paymentCurrency;
  const { draft, change, total } = useAdSaleLeadFields({ leads: true, pricing: sale.leadPricing, setPricing: sale.setLeadPricing,
    advertiserId: sale.selectedAdvertiserId, currency, load });
  const problem = saleProblem(sale, "lead"), wrongCount = problem === "newSale.problem.lead" && !(Number.isInteger(Number(draft.count)) && Number(draft.count) > 0);
  return <>
    <div className="grid grid-cols-2 gap-x-2">
      <StepField label={t("adSale.pricePerLead")} invalid={Boolean(problem) && !(wrongCount && Number(draft.price.replace(",", ".")) > 0)}><CurrencyAmountInput currency={currencyLabel(currency, locale)} aria-label={t("adSale.pricePerLead")}
        inputMode="decimal" value={draft.price} onChange={event => change({ ...draft, price: event.target.value })} /></StepField>
      <StepField label={t("adSale.leadCount")} invalid={wrongCount}><input aria-label={t("adSale.leadCount")} inputMode="numeric" value={draft.count}
        onChange={event => change({ ...draft, count: event.target.value })} /></StepField>
    </div>
    {total && <output className="block text-right text-[17px] font-[640] tabular-nums">{moneyLabel(total, currency, locale)}</output>}
    <StepHint>{t("newSale.leadHint")}</StepHint>
  </>;
}
