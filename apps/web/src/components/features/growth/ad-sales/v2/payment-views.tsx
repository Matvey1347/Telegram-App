"use client";

import { currencyLabel, withCurrency } from "@/lib/features/finance/currency-label";
import { ArrowUpRight } from "lucide-react";
import { DisplayMoneyAmount } from "@/components/ui/display-money-amount";
import { Button } from "@/components/ui/v2/primitives";
import { StepFold, StepGroup, StepHint, StepRow } from "@/components/ui/v2/step-parts";
import { channelName } from "@/lib/channel-name";
import { accountDisplayName } from "@/lib/features/finance/account-display";
import { sumMoneyAmounts, toNumber } from "@/lib/features/growth/telegram-ad-sales";
import { useDealText } from "../../use-deal-text";
import type { DealOverviewProps } from "../ad-sales-deal-overview";
import type { PaymentDraft } from "../ad-sales-sale-detail-editors";
import { PaymentAllocationEditor } from "../payment-allocation-editor";
import { resolvePaymentTime } from "../payment-time";
import type { RegisterPaymentPayload } from "../register-payment-form";
import { usableExpectedAccount } from "../deal-expected-account";
import { useDealCurrencyChange } from "../use-deal-currency-change";
import { useRegisterPayment } from "../use-register-payment";
import { outstandingAmount, placementMoney, receivedMoney } from "./deal-figures";
import type { DealView } from "./deal-view";
import { PaymentFields } from "./payment-fields";
import { placementDateText } from "./placement-rows";
import { activePlacements } from "./sales-list-model";
import { useDealMoney } from "./use-deal-money";
import { ViewFooter } from "./view-footer";

/** The sum as the server shows it, until another one is typed. */
function PaymentSum({ sale, payment }: { sale: DealOverviewProps["sale"]; payment: PaymentDraft }) {
  const typed = sale.payments?.find((item) => item.id === payment.id)?.amount !== payment.amount;
  return <>+<DisplayMoneyAmount money={typed ? payment : sale.displayPaymentAmounts?.[payment.id] ?? payment} /></>;
}

function usePaymentCaption({ accounts, paymentTimezone = "UTC" }: DealOverviewProps) {
  const { t, locale } = useDealText();
  return (payment: PaymentDraft) => {
    const account = accounts.find((item) => item.id === payment.accountId);
    const at = resolvePaymentTime(payment.paidDate, payment.paidTime, paymentTimezone);
    return [account ? accountDisplayName(account) : t("dealCard.payment.account"),
      at && placementDateText(at.getTime(), paymentTimezone, locale)].filter(Boolean).join(", ");
  };
}

/** Income as «Деньги» draws it: up to the right, without a plate. To be replaced by its shared `Direction` once #2151 is in main. */
const IncomeIcon = () => <span aria-hidden data-kind="income" className="grid size-7 shrink-0 place-items-center text-emerald-300"><ArrowUpRight size={24} /></span>;

/** «Оплата» on the card: every payment is a row; without `onView` it only tells what came. */
export function PaymentRows({ overview, onView }: { overview: DealOverviewProps; onView?: (view: DealView) => void }) {
  const { t } = useDealText();
  const caption = usePaymentCaption(overview);
  if (!overview.payments.length) return null;
  return <StepGroup title={t("dealCard.pay.title")}>
    {overview.payments.map((payment) => {
      const title = <PaymentSum sale={overview.sale} payment={payment} />, details = [caption(payment), payment.notes].filter(Boolean).join(" · ");
      return onView ? <StepRow key={payment.id} avatar={<IncomeIcon />} title={title} caption={details} onClick={() => onView(`payment:${payment.id}`)} />
        : <div key={payment.id} className="flex min-h-16 items-center gap-3 border-b border-neutral-800 py-2.5 last:border-0"><IncomeIcon />
          <p className="min-w-0 flex-1 wrap-anywhere text-[13px] text-neutral-500"><span className="block text-[15px] font-[600] text-neutral-100">{title}</span>{details}</p></div>;
    })}
  </StepGroup>;
}

/** One recorded payment: what the deal has received, the payment itself and its removal. */
export function PaymentView({ overview, payment, dirty }: { overview: DealOverviewProps; payment: PaymentDraft; dirty: boolean }) {
  const { t } = useDealText();
  const format = useDealMoney();
  const { sale, channels, paymentTimezone = "UTC", onDeletePayment } = overview;
  const caption = usePaymentCaption(overview);
  const change = useDealCurrencyChange({ sale, accounts: overview.accounts, onChangeCurrency: overview.onChangeCurrency, onPayment: overview.onPayment });
  const channel = (id: string) => channels.get(id)?.title ?? t("dealCard.channelFallback");
  const currency = sale.settlementCurrency;
  // What another currency brought is told next to it: added up, the two would be neither.
  const covered = (placement: { id: string; currency: string; paidAllocatedAmount?: string | null }) => {
    const money = placementMoney(sale, placement);
    if (!money.foreign.length) return format(placement.paidAllocatedAmount || 0, placement.currency);
    return [...(money.received > 0 ? [{ amount: money.received, currency: placement.currency }] : []), ...money.foreign]
      .map((item) => format(item.amount, item.currency)).join(" + ");
  };
  return <>
    <header className="mb-5 text-center">
      <h3 className="text-[34px] font-bold tabular-nums text-blue-300"><PaymentSum sale={sale} payment={payment} /></h3>
      <p className="text-[13px] text-neutral-500">{caption(payment)}</p>
      {payment.notes && <p className="text-[13px] text-neutral-500 wrap-anywhere">{payment.notes}</p>}
    </header>
    {activePlacements(sale).length > 0 && <StepGroup title={t("dealCard.pay.coverage")}>
      <ul className="text-[15px]">
        {activePlacements(sale).map((placement) => <li key={placement.id} className="flex min-h-11 items-center justify-between gap-3 border-b border-neutral-800 py-2 last:border-0">
          <span className="min-w-0 wrap-anywhere">{channel(placement.telegramChannelId)}</span>
          <span className="shrink-0 tabular-nums text-neutral-500">{t("dealCard.pay.of", {
            paid: covered(placement), price: format(placement.agreedPrice, placement.currency) })}</span>
        </li>)}
      </ul>
    </StepGroup>}
    {change.pending && <div role="status" className="mb-3 space-y-3 rounded-2xl bg-amber-950 p-3.5 text-sm text-amber-300">
      <p>{t("dealCard.finance.confirmCurrency", { from: currencyLabel(currency), to: currencyLabel(change.pending.currency) })}</p>
      {change.changeError && <p role="alert" className="text-rose-300">{change.changeError}</p>}
      <div className="grid gap-2">
        <Button loading={change.changing} onClick={() => void change.confirmCurrencyChange()}>{t("dealCard.finance.changeCurrency", { currency: currencyLabel(change.pending.currency) })}</Button>
        <Button variant="secondary" disabled={change.changing} onClick={change.keepCurrency}>{t("dealCard.finance.keepCurrency", { currency: currencyLabel(currency) })}</Button>
      </div>
    </div>}
    <StepFold title={t("dealCard.pay.details")}>
      {payment.currency !== currency && <p className="mb-2.5 text-[13px] text-amber-300">{t("dealCard.finance.historical")}</p>}
      <PaymentFields payment={payment} accounts={change.editorAccounts} timezone={paymentTimezone} onChange={(patch) => change.patchPayment(payment.id, patch)} />
      <StepHint>{t(overview.onChangeCurrency ? "dealCard.finance.currencyHint" : "dealCard.finance.sameCurrencyHint", { currency: currencyLabel(currency) })}</StepHint>
      <div className="mt-3"><PaymentAllocationEditor payment={payment} sale={sale} channelTitles={new Map([...channels].map(([id, item]) => [id, channelName(item.title)]))}
        onChange={(allocations) => overview.onPayment(payment.id, { allocations })} /></div>
    </StepFold>
    {onDeletePayment && <Button variant="danger" className="my-4 w-full" onClick={() => onDeletePayment(payment.id)}>{t("dealCard.finance.delete")}</Button>}
    {dirty && <ViewFooter error={overview.error} loading={overview.saving} onClick={() => void overview.onSave()}>{t("dealCard.save")}</ViewFooter>}
  </>;
}

/** «Новая оплата»: it closes a regular deal; a deal paid per lead may get several. */
export function NewPaymentView({ overview, onSubmit }: { overview: DealOverviewProps; onSubmit: (payload: RegisterPaymentPayload) => Promise<void> }) {
  const { t } = useDealText();
  const format = useDealMoney();
  const { sale, paymentTimezone = "UTC" } = overview;
  const currency = sale.settlementCurrency;
  const form = useRegisterPayment({ sale, accounts: overview.accounts, defaultCurrency: currency, paymentTimezone, onSubmit,
    preferredAccountId: usableExpectedAccount(sale, overview.accounts, overview.expectedAccount?.value)?.id });
  const leads = sale.dealKind === "LEADS";
  const { received, foreign } = receivedMoney((sale.payments ?? []).filter((payment) => payment.status !== "VOIDED"), currency);
  const left = (paid: number) => outstandingAmount({ leads, total: toNumber(sale.totalAgreedAmount), received: paid, foreign });
  const rest = left(received) ?? 0, after = left(sumMoneyAmounts([received, form.amount])) ?? 0;
  const covered = form.allocation.allocations.length;
  return <>
    {leads && rest > 0 && <p className="mb-3 text-center text-[13px] text-neutral-500">{t("dealCard.pay.summary", {
      total: format(sale.totalAgreedAmount, currency), received: format(received, currency), left: format(rest, currency) })}</p>}
    {!form.preferredAccount && <p role="status" className="mb-3 text-sm text-amber-300">{t("dealCard.payment.noAccount", { currency: currencyLabel(currency) })}</p>}
    <fieldset className="contents" disabled={form.locked}>
      <PaymentFields payment={form.payment} accounts={form.matchingAccounts} timezone={paymentTimezone} onChange={form.change} />
    </fieldset>
    {form.amount > 0 && <div className="mb-4 rounded-2xl border border-neutral-800 px-4 py-3 text-[15px]">
      {covered > 0 && <p>{t(covered === 1 ? "dealCard.payment.coveredOne" : "dealCard.payment.coveredMany", { count: covered })}</p>}
      {rest > 0 && <p>{after > 0 ? t("dealCard.pay.after", { amount: format(after, currency) }) : t("dealCard.pay.afterPaid")}</p>}
      {form.allocation.unallocatedAmount !== "0" && <p className="text-[13px] text-neutral-500">
        {t("dealCard.payment.unallocated", { amount: withCurrency(form.allocation.unallocatedAmount, form.payment.currency) })}</p>}
    </div>}
    {form.unconfirmed && <p role="status" className="mb-3 text-sm text-amber-300">{t("dealCard.payment.unconfirmed")}</p>}
    <ViewFooter error={form.error} loading={form.isBusy} disabled={form.blocked} onClick={() => void form.submit()}>{t("dealCard.pay.record")}</ViewFooter>
  </>;
}
