"use client";

import { ArrowDownLeft } from "lucide-react";
import { DisplayMoneyAmount } from "@/components/ui/display-money-amount";
import { Button } from "@/components/ui/v2/primitives";
import { StepFold, StepGroup, StepHint, StepIcon, StepRow } from "@/components/ui/v2/step-parts";
import { accountDisplayName } from "@/lib/features/finance/account-display";
import { sumMoneyAmounts, toNumber } from "@/lib/features/growth/telegram-ad-sales";
import { useDealText } from "../../use-deal-text";
import type { DealOverviewProps } from "../ad-sales-deal-overview";
import type { PaymentDraft } from "../ad-sales-sale-detail-editors";
import { PaymentAllocationEditor } from "../payment-allocation-editor";
import { resolvePaymentTime } from "../payment-time";
import type { RegisterPaymentPayload } from "../register-payment-form";
import { useDealCurrencyChange } from "../use-deal-currency-change";
import { useRegisterPayment } from "../use-register-payment";
import { outstandingAmount } from "./deal-figures";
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

/** «Оплата» on the card: every payment is a row that opens its own screen. */
export function PaymentRows({ overview, onView }: { overview: DealOverviewProps; onView: (view: DealView) => void }) {
  const { t } = useDealText();
  const caption = usePaymentCaption(overview);
  if (!overview.payments.length) return null;
  return <StepGroup title={t("dealCard.pay.title")}>
    {overview.payments.map((payment) => <StepRow key={payment.id} avatar={<StepIcon Icon={ArrowDownLeft} tone="green" />}
      title={<PaymentSum sale={overview.sale} payment={payment} />}
      caption={[caption(payment), payment.notes].filter(Boolean).join(" · ")} onClick={() => onView(`payment:${payment.id}`)} />)}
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
            paid: format(placement.paidAllocatedAmount || 0, placement.currency), price: format(placement.agreedPrice, placement.currency) })}</span>
        </li>)}
      </ul>
    </StepGroup>}
    {change.pending && <div role="status" className="mb-3 space-y-3 rounded-2xl bg-amber-950 p-3.5 text-sm text-amber-300">
      <p>{t("dealCard.finance.confirmCurrency", { from: currency, to: change.pending.currency })}</p>
      {change.changeError && <p role="alert" className="text-rose-300">{change.changeError}</p>}
      <div className="grid gap-2">
        <Button loading={change.changing} onClick={() => void change.confirmCurrencyChange()}>{t("dealCard.finance.changeCurrency", { currency: change.pending.currency })}</Button>
        <Button variant="secondary" disabled={change.changing} onClick={change.keepCurrency}>{t("dealCard.finance.keepCurrency", { currency })}</Button>
      </div>
    </div>}
    <StepFold title={t("dealCard.pay.details")}>
      {payment.currency !== currency && <p className="mb-2.5 text-[13px] text-amber-300">{t("dealCard.finance.historical")}</p>}
      <PaymentFields payment={payment} accounts={change.editorAccounts} timezone={paymentTimezone} onChange={(patch) => change.patchPayment(payment.id, patch)} />
      <StepHint>{t(overview.onChangeCurrency ? "dealCard.finance.currencyHint" : "dealCard.finance.sameCurrencyHint", { currency })}</StepHint>
      <div className="mt-3"><PaymentAllocationEditor payment={payment} sale={sale} channelTitles={new Map([...channels].map(([id, item]) => [id, item.title]))}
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
  const form = useRegisterPayment({ sale, accounts: overview.accounts, defaultCurrency: currency, paymentTimezone, onSubmit });
  const leads = sale.dealKind === "LEADS", received = toNumber(sale.totalPaidAmount);
  const left = (paid: number) => outstandingAmount({ leads, total: toNumber(sale.totalAgreedAmount), received: paid });
  const after = left(sumMoneyAmounts([received, form.amount]));
  const covered = form.allocation.allocations.length;
  return <>
    {leads && left(received) > 0 && <p className="mb-3 text-center text-[13px] text-neutral-500">{t("dealCard.pay.summary", {
      total: format(sale.totalAgreedAmount, currency), received: format(received, currency), left: format(left(received), currency) })}</p>}
    {!form.preferredAccount && <p role="status" className="mb-3 text-sm text-amber-300">{t("dealCard.payment.noAccount", { currency })}</p>}
    <PaymentFields payment={form.payment} accounts={form.matchingAccounts} timezone={paymentTimezone} onChange={form.change} />
    {form.amount > 0 && <div className="mb-4 rounded-2xl border border-neutral-800 px-4 py-3 text-[15px]">
      {covered > 0 && <p>{t(covered === 1 ? "dealCard.payment.coveredOne" : "dealCard.payment.coveredMany", { count: covered })}</p>}
      {left(received) > 0 && <p>{after > 0 ? t("dealCard.pay.after", { amount: format(after, currency) }) : t("dealCard.pay.afterPaid")}</p>}
      {form.allocation.unallocatedAmount !== "0" && <p className="text-[13px] text-neutral-500">
        {t("dealCard.payment.unallocated", { amount: `${form.allocation.unallocatedAmount} ${form.payment.currency}` })}</p>}
    </div>}
    <ViewFooter error={form.error} loading={form.isBusy} disabled={form.blocked} onClick={() => void form.submit()}>{t("dealCard.pay.record")}</ViewFooter>
  </>;
}
