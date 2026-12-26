"use client";

import { Clock, Gift } from "lucide-react";
import type { ReactNode } from "react";
import { DateInput, TimeInput } from "@/components/ui/primitives";
import { CurrencyAmountInput } from "@/components/ui/currency-amount-input";
import { Select } from "@/components/ui/v2/primitives";
import { StepField, StepFold, StepHint, StepSwitch } from "@/components/ui/v2/step-parts";
import type { Account, TelegramChannel } from "@/lib/api";
import { accountDisplayName } from "@/lib/features/finance/account-display";
import { currencyLabel, moneyLabel } from "@/lib/features/finance/currency-label";
import { channelLocalDateKey } from "@/lib/features/growth/telegram-ad-sales";
import { useI18n } from "@/providers/i18n-provider";
import { useAdSaleLeadFields } from "../../ad-sale-lead-fields";
import { unknownAccountText, type UnknownAccount } from "../../deal-expected-account";
import { PlacementSettings } from "./placement-settings";
import { saleProblem } from "./sale-problems";
import { dayLabel, isDate, quoteProblem, type NewSale } from "./shared";

/** `expected`: the money has not come yet, so the account may stay unchosen. `unknown`: the one of the draft, which can be taken out also from an empty list. */
export function AccountField({ accounts, value, invalid, expected, unknown, onChange }: { accounts: Account[]; value: string; invalid?: boolean; expected?: boolean; unknown?: UnknownAccount | null; onChange: (id: string) => void }) {
  const { t, locale } = useI18n(), label = t(expected ? "newSale.expectedAccount" : "newSale.account");
  return <StepField label={label} plain invalid={invalid} hint={unknown && t(unknownAccountText(unknown))}>
    <Select aria-label={label} value={unknown?.id ?? value} onChange={event => onChange(event.target.value)}>
      {expected && <option value="">{t("newSale.noAccount")}</option>}
      {unknown && <option value={unknown.id}>{t("newSale.draftAccount")}</option>}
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
  const { externalSale, financeSkipped, paymentLater, networkPricing, quotePreview, unknownAccount } = sale;
  // No currency is better than a wrong one.
  const currency = unknownAccount ? "" : sale.paymentCurrency;
  const ready = quotePreview.hasResolvedQuote;
  const total = networkPricing.mode === "per-placement" ? networkPricing.allocatedTotal.toFixed(2) : networkPricing.totalPrice;
  const problem = saleProblem(sale, "price"), wrongAccount = problem === "newSale.problem.account" || problem === "newSale.problem.accountsLoading" || problem === "newSale.problem.accountUnknown", wrongPaidAt = problem === "newSale.problem.paidAt";
  const wrongTotal = Boolean(problem) && problem !== "newSale.quoting" && !wrongAccount && !wrongPaidAt;
  const amount = externalSale
    ? <StepField label={t("newSale.received")} big invalid={wrongTotal}>
      <CurrencyAmountInput currency={currencyLabel(currency, i18n.locale)} aria-label={t("newSale.received")} inputMode="decimal" value={sale.externalAmount}
        onChange={event => sale.setExternalAmount(event.target.value)} />
    </StepField>
    : <StepField label={t("newSale.total")} big invalid={wrongTotal} hint={!ready ? quotePreview.errors.length ? undefined : t("newSale.quoting")
      : networkPricing.recommendedTotal > 0 ? undefined : t("newSale.noListPrice")}>
      <CurrencyAmountInput currency={currencyLabel(currency, i18n.locale)} aria-label={t("newSale.total")} inputMode="decimal" value={total} disabled={!ready}
        onChange={event => { onEdit(); networkPricing.setTotalPrice(event.target.value); }} />
    </StepField>;
  const paid = <>
    <AccountField accounts={accounts} value={sale.accountId} invalid={wrongAccount} expected={paymentLater} unknown={unknownAccount} onChange={onAccount} />
    {!paymentLater && <PaidAtFields date={sale.paymentDate} time={sale.paymentTime} timezone={timezone} invalid={wrongPaidAt}
      onDate={value => { onEdit(); sale.setPaymentDate(value); }} onTime={value => { onEdit(); sale.setPaymentTime(value); }} />}
  </>;
  if (externalSale) return <>{amount}{paid}</>;
  return <>
    <div className="mb-3">
      <StepSwitch Icon={Gift} label={t("newSale.free")} checked={financeSkipped} onChange={on => { onEdit(); sale.choosePayment("free", on); }} />
      <StepSwitch Icon={Clock} label={t("newSale.payLater")} checked={paymentLater} onChange={on => { onEdit(); sale.choosePayment("later", on); }} />
    </div>
    {!financeSkipped && <>
      {amount}
      {quotePreview.errors[0] && <p role="alert" className="mb-3 text-sm text-rose-300">{quoteProblem(i18n, sale)}</p>}
      {paid}
      <PlacementSettings sale={sale} channels={channels} prices onEdit={onEdit} />
    </>}
  </>;
}

export function LeadStep({ sale, load, children }: { sale: NewSale; load?: (advertiserId: string, currency: string) => Promise<{ unitPrice: string | null }>; children?: ReactNode }) {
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
    {children}
  </>;
}
