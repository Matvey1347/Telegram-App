"use client";

import { currencyLabel, moneyLabel } from "@/lib/features/finance/currency-label";
import type { TelegramAdSale } from "@telegram-system/shared";
import { Fragment, useState } from "react";
import { CreditCard, Trash2 } from "lucide-react";
import { DisplayMoneyAmount } from "@/components/ui/display-money-amount";
import { Button, IconButton, ToggleRow } from "@/components/ui/primitives";
import type { Account } from "@/lib/api";
import {
  PaymentEditor,
  type PaymentDraft,
} from "./ad-sales-sale-detail-editors";
import {
  RegisterPaymentForm,
  type RegisterPaymentPayload,
} from "./register-payment-form";

import { useDealText } from "../use-deal-text";
import { PaymentAllocationEditor } from "./payment-allocation-editor";
import { usableExpectedAccount, type ExpectedAccount } from "./deal-expected-account";
import { useDealCurrencyChange, type DealCurrencyChange } from "./use-deal-currency-change";

export type { DealCurrencyChange };

/** A live deal that has receipts and still owes money takes one more receipt; the recorded ones stay as they are. */
export function owesMore(sale: TelegramAdSale, freeDeal = false) {
  return !freeDeal && !sale.financeSkipped && sale.status !== "CANCELLED" &&
    Number(sale.totalPaidAmount || 0) > 0 && Number(sale.outstandingAmount || 0) > 0;
}

export function DealFinanceTransaction({
  sale,
  payments,
  accounts,
  open,
  onToggle,
  adding,
  onAdding,
  onPayment,
  onCreatePayment,
  onDeletePayment,
  onChangeCurrency,
  paymentTimezone,
  channelTitles,
  freeDeal = false,
  refundsPaidDeal = false,
  onFreeDeal,
  expectedAccount,
}: {
  sale: TelegramAdSale;
  payments: PaymentDraft[];
  accounts: Account[];
  open: boolean;
  /** Left out for a member who may change nothing here: the received sums are only shown. */
  onToggle?: () => void;
  /** The open block shows a new receipt for the debt instead of the recorded ones. */
  adding: boolean;
  onAdding: (adding: boolean) => void;
  onPayment: (id: string, patch: Partial<PaymentDraft>) => void;
  onCreatePayment?: (payload: RegisterPaymentPayload) => Promise<void>;
  onDeletePayment?: (id: string) => void;
  /** Moves the whole deal, with its payment, to the currency of the chosen account. */
  onChangeCurrency?: (payload: DealCurrencyChange) => Promise<void>;
  paymentTimezone?: string;
  channelTitles: Map<string, string>;
  /** Explicit owner choice: the whole deal is free (prices and payments become 0, nothing is converted). */
  freeDeal?: boolean;
  refundsPaidDeal?: boolean;
  onFreeDeal?: (free: boolean) => void;
  /** Where the money of this unpaid deal is expected: a new payment starts with it. */
  expectedAccount?: ExpectedAccount;
}) {
  const { t } = useDealText();
  const dealCurrency = sale.settlementCurrency;
  const { pending, changing, changeError, editorAccounts, confirmCurrencyChange, keepCurrency, patchPayment } =
    useDealCurrencyChange({ sale, accounts, onChangeCurrency, onPayment });
  const [sending, setSending] = useState(false);
  const createPayment = async (payload: RegisterPaymentPayload) => {
    setSending(true);
    try {
      await onCreatePayment?.(payload);
    } finally {
      setSending(false);
    }
  };
  const canAdd = Boolean(onCreatePayment) && payments.length > 0 && owesMore(sale, freeDeal);
  const showNew = open && canAdd && adding;
  const toggle = () => {
    onAdding(false);
    onToggle?.();
  };
  const freeToggle = onFreeDeal ? (
    <ToggleRow
      checked={freeDeal}
      onChange={onFreeDeal}
      label={t("dealCard.finance.free")}
      description={refundsPaidDeal ? t("dealCard.finance.freePaidHint") : t("dealCard.finance.freeHint")}
    />
  ) : null;
  return (
    <section className="rounded-xl border border-neutral-800 bg-neutral-950/45 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <CreditCard size={20} className="text-neutral-400" />
          <div>
            <h4 className="font-medium text-white">{t("dealCard.finance.title")}</h4>
            <p className="text-sm text-neutral-500">
              {payments.map((payment, index) => (
                <Fragment key={payment.id}>
                  {index > 0 ? " · " : null}
                  <DisplayMoneyAmount money={sale.displayPaymentAmounts?.[payment.id] ?? payment} />
                </Fragment>
              ))}
              {payments.length ? ` ${t("dealCard.finance.linked")}` : t("dealCard.finance.none")}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
        {onDeletePayment && payments.length === 1 ? (
          <button type="button" aria-label={t("dealCard.finance.delete")} title={t("dealCard.finance.delete")}
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-rose-800 text-rose-300 hover:bg-rose-950 focus-visible:outline focus-visible:outline-blue-500"
            disabled={sending}
            onClick={() => onDeletePayment(payments[0].id)}>
            <Trash2 size={16} />
          </button>
        ) : null}
        {onToggle ? <IconButton
          type="button"
          aria-label={
            payments.length ? t("dealCard.finance.edit") : t("dealCard.finance.create")
          }
          disabled={sending}
          onClick={showNew ? () => onAdding(false) : toggle}
        /> : null}
        </div>
      </div>
      {canAdd && !showNew ? (
        <Button type="button" className="mt-4 w-full" onClick={() => {
          onAdding(true);
          if (!open) onToggle?.();
        }}>{t("dealCard.finance.add")}</Button>
      ) : null}
      {open && payments.length && !showNew ? (
        <div className="mt-4 space-y-3 border-t border-neutral-800 pt-4">
          <p className="text-xs text-neutral-400">{onChangeCurrency
            ? t("dealCard.finance.currencyHint", { currency: currencyLabel(dealCurrency) })
            : t("dealCard.finance.sameCurrencyHint", { currency: currencyLabel(dealCurrency) })}</p>
          {freeToggle}
          {pending ? (
            <div className="space-y-3 rounded-lg border border-amber-700 bg-amber-950/40 p-3 text-sm text-amber-100">
              <p>{t("dealCard.finance.confirmCurrency", { from: currencyLabel(dealCurrency), to: currencyLabel(pending.currency) })}</p>
              {changeError ? <p role="alert" className="text-rose-300">{changeError}</p> : null}
              <div className="flex flex-wrap gap-2">
                <Button type="button" disabled={changing} onClick={() => void confirmCurrencyChange()}>{t("dealCard.finance.changeCurrency", { currency: currencyLabel(pending.currency) })}</Button>
                <Button type="button" variant="secondary" disabled={changing} onClick={keepCurrency}>{t("dealCard.finance.keepCurrency", { currency: currencyLabel(dealCurrency) })}</Button>
              </div>
            </div>
          ) : null}
          {payments.map((payment) => (
            <div key={payment.id} className="space-y-3">
              <p className="text-xs text-neutral-400">{t("dealCard.finance.timeHint", { timezone: paymentTimezone ?? "UTC" })}</p>
              {payment.currency !== sale.settlementCurrency && <p className="text-xs text-amber-300">{t("dealCard.finance.historical")}</p>}
              <PaymentEditor
                payment={payment}
                accounts={editorAccounts}
                showNotes={false}
                onChange={(patch) => patchPayment(payment.id, patch)}
              />
              <PaymentAllocationEditor payment={payment} sale={sale} channelTitles={channelTitles} onChange={(allocations) => onPayment(payment.id, { allocations })} />
            </div>
          ))}
          {onDeletePayment && payments.length > 1 ? payments.map((payment) => (
            <button key={payment.id} type="button" aria-label={t("dealCard.finance.deleteAmount", { amount: moneyLabel(payment.amount, payment.currency) })}
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-rose-800 text-rose-300"
              onClick={() => onDeletePayment(payment.id)}>
              <Trash2 size={16} />
            </button>
          )) : null}
        </div>
      ) : open && (onCreatePayment || onFreeDeal) ? (
        <div className="mt-4 space-y-3 border-t border-neutral-800 pt-4">
          {showNew ? null : freeToggle}
          {onCreatePayment ? <RegisterPaymentForm
            sale={sale}
            accounts={accounts}
            defaultCurrency={sale.settlementCurrency}
            preferredAccountId={usableExpectedAccount(sale, accounts, expectedAccount?.value)?.id}
            paymentTimezone={paymentTimezone}
            onCancel={toggle}
            onSubmit={createPayment}
          /> : null}
        </div>
      ) : null}
    </section>
  );
}
