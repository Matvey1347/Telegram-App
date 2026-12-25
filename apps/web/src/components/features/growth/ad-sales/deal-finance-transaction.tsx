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

import { PaymentAllocationEditor } from "./payment-allocation-editor";
import { DealExpectedAccount, usableExpectedAccount, type ExpectedAccount } from "./deal-expected-account";

export type DealCurrencyChange = { currency: string; accountId: string };

export function DealFinanceTransaction({
  sale,
  payments,
  accounts,
  open,
  onToggle,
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
  onToggle: () => void;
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
  /** Where the money of this unpaid deal is expected; offered until a payment is recorded. */
  expectedAccount?: ExpectedAccount;
}) {
  const dealCurrency = sale.settlementCurrency;
  const [pending, setPending] = useState<DealCurrencyChange | null>(null);
  const [changing, setChanging] = useState(false);
  const [changeError, setChangeError] = useState("");
  // Deal-currency accounts first, then the others grouped by currency.
  const editorAccounts = onChangeCurrency
    ? [...accounts].sort((a, b) =>
        Number(b.currency === dealCurrency) - Number(a.currency === dealCurrency) || a.currency.localeCompare(b.currency))
    : accounts.filter((account) => account.currency === dealCurrency);
  const confirmCurrencyChange = async () => {
    if (!pending || !onChangeCurrency) return;
    setChanging(true);
    setChangeError("");
    try {
      await onChangeCurrency(pending);
    } catch (cause) {
      setChangeError(cause instanceof Error ? cause.message : "Could not change the deal currency.");
    } finally {
      setChanging(false);
    }
  };
  const freeToggle = onFreeDeal ? (
    <ToggleRow
      checked={freeDeal}
      onChange={onFreeDeal}
      label="Free"
      description={refundsPaidDeal ? "Payments will be set to 0 and placement prices become 0. Money and accounts are not converted." : "Placement prices become 0, no payment needed."}
    />
  ) : null;
  return (
    <section className="rounded-xl border border-neutral-800 bg-neutral-950/45 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <CreditCard size={20} className="text-neutral-400" />
          <div>
            <h4 className="font-medium text-white">Finance transaction</h4>
            <p className="text-sm text-neutral-500">
              {payments.map((payment, index) => (
                <Fragment key={payment.id}>
                  {index > 0 ? " · " : null}
                  <DisplayMoneyAmount money={sale.displayPaymentAmounts?.[payment.id] ?? payment} />
                </Fragment>
              ))}
              {payments.length ? " linked" : "No finance transaction linked"}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
        {onDeletePayment && payments.length === 1 ? (
          <button type="button" aria-label="Delete transaction" title="Delete transaction"
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-rose-800 text-rose-300 hover:bg-rose-950 focus-visible:outline focus-visible:outline-blue-500"
            onClick={() => onDeletePayment(payments[0].id)}>
            <Trash2 size={16} />
          </button>
        ) : null}
        <IconButton
          type="button"
          aria-label={
            payments.length ? "Edit transaction" : "Create finance transaction"
          }
          onClick={onToggle}
        />
        </div>
      </div>
      {expectedAccount && !payments.length && !freeDeal ? (
        <div className="mt-4"><DealExpectedAccount sale={sale} accounts={accounts} {...expectedAccount} /></div>
      ) : null}
      {open && payments.length ? (
        <div className="mt-4 space-y-3 border-t border-neutral-800 pt-4">
          <p className="text-xs text-neutral-400">{onChangeCurrency
            ? `The deal is in ${currencyLabel(dealCurrency)}. Choosing an account in another currency changes the currency of the whole deal after you confirm; amounts are never converted.`
            : `Use an account in the deal currency (${currencyLabel(dealCurrency)}). Cross-currency allocations require separate review; there is no implicit currency conversion.`}</p>
          {freeToggle}
          {pending ? (
            <div className="space-y-3 rounded-lg border border-amber-700 bg-amber-950/40 p-3 text-sm text-amber-100">
              <p>Change the deal currency from {currencyLabel(dealCurrency)} to {currencyLabel(pending.currency)}? Amounts stay the same; there is no conversion.</p>
              {changeError ? <p role="alert" className="text-rose-300">{changeError}</p> : null}
              <div className="flex flex-wrap gap-2">
                <Button type="button" disabled={changing} onClick={() => void confirmCurrencyChange()}>Change currency to {currencyLabel(pending.currency)}</Button>
                <Button type="button" variant="secondary" disabled={changing} onClick={() => { setPending(null); setChangeError(""); }}>Keep {currencyLabel(dealCurrency)}</Button>
              </div>
            </div>
          ) : null}
          {payments.map((payment) => (
            <div key={payment.id} className="space-y-3">
              <p className="text-xs text-neutral-400">Actual payment time ({paymentTimezone ?? "UTC"}), independent of the placement schedule.</p>
              {payment.currency !== sale.settlementCurrency && <p className="text-xs text-amber-300">This historical payment differs from the deal currency. Review its amount and allocations before changing the financial record.</p>}
              <PaymentEditor
                payment={payment}
                accounts={editorAccounts}
                showNotes={false}
                onChange={(patch) => {
                  // Another currency is never drafted: it is one confirmed change of the whole deal.
                  if (patch.accountId && patch.currency && patch.currency !== dealCurrency) {
                    setChangeError("");
                    setPending({ accountId: patch.accountId, currency: patch.currency });
                  } else onPayment(payment.id, patch);
                }}
              />
              <PaymentAllocationEditor payment={payment} sale={sale} channelTitles={channelTitles} onChange={(allocations) => onPayment(payment.id, { allocations })} />
            </div>
          ))}
          {onDeletePayment && payments.length > 1 ? payments.map((payment) => (
            <button key={payment.id} type="button" aria-label={`Delete transaction ${moneyLabel(payment.amount, payment.currency)}`}
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-rose-800 text-rose-300"
              onClick={() => onDeletePayment(payment.id)}>
              <Trash2 size={16} />
            </button>
          )) : null}
        </div>
      ) : open && (onCreatePayment || onFreeDeal) ? (
        <div className="mt-4 space-y-3 border-t border-neutral-800 pt-4">
          {freeToggle}
          {onCreatePayment ? <RegisterPaymentForm
            sale={sale}
            accounts={accounts}
            defaultCurrency={sale.settlementCurrency}
            preferredAccountId={usableExpectedAccount(sale, accounts, expectedAccount?.value)?.id}
            paymentTimezone={paymentTimezone}
            onCancel={onToggle}
            onSubmit={onCreatePayment}
          /> : null}
        </div>
      ) : null}
    </section>
  );
}
