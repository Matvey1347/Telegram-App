"use client";

import type { TelegramAdSale } from "@telegram-system/shared";
import { Fragment } from "react";
import { CreditCard, Trash2 } from "lucide-react";
import { DisplayMoneyAmount } from "@/components/ui/display-money-amount";
import { IconButton } from "@/components/ui/primitives";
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

export function DealFinanceTransaction({
  sale,
  payments,
  accounts,
  open,
  onToggle,
  onPayment,
  onCreatePayment,
  onDeletePayment,
  paymentTimezone,
  channelTitles,
}: {
  sale: TelegramAdSale;
  payments: PaymentDraft[];
  accounts: Account[];
  open: boolean;
  onToggle: () => void;
  onPayment: (id: string, patch: Partial<PaymentDraft>) => void;
  onCreatePayment?: (payload: RegisterPaymentPayload) => Promise<void>;
  onDeletePayment?: (id: string) => void;
  paymentTimezone?: string;
  channelTitles: Map<string, string>;
}) {
  const matchingAccounts = accounts.filter((account) => account.currency === sale.settlementCurrency);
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
      {open && payments.length ? (
        <div className="mt-4 space-y-3 border-t border-neutral-800 pt-4">
          <p className="text-xs text-neutral-400">Use an account in the deal currency ({sale.settlementCurrency}). Cross-currency allocations require separate review; there is no implicit currency conversion.</p>
          {payments.map((payment) => (
            <div key={payment.id} className="space-y-3">
              <p className="text-xs text-neutral-400">Actual payment time ({paymentTimezone ?? "UTC"}), independent of the placement schedule.</p>
              {payment.currency !== sale.settlementCurrency && <p className="text-xs text-amber-300">This historical payment differs from the deal currency. Review its amount and allocations before changing the financial record.</p>}
              <PaymentEditor
                payment={payment}
                accounts={matchingAccounts}
                showNotes={false}
                onChange={(patch) => onPayment(payment.id, patch)}
              />
              <PaymentAllocationEditor payment={payment} sale={sale} channelTitles={channelTitles} onChange={(allocations) => onPayment(payment.id, { allocations })} />
            </div>
          ))}
          {onDeletePayment && payments.length > 1 ? payments.map((payment) => (
            <button key={payment.id} type="button" aria-label={`Delete transaction ${payment.amount} ${payment.currency}`}
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-rose-800 text-rose-300"
              onClick={() => onDeletePayment(payment.id)}>
              <Trash2 size={16} />
            </button>
          )) : null}
        </div>
      ) : open && onCreatePayment ? (
        <div className="mt-4 border-t border-neutral-800 pt-4">
          <RegisterPaymentForm
            sale={sale}
            accounts={accounts}
            defaultCurrency={sale.settlementCurrency}
            paymentTimezone={paymentTimezone}
            onCancel={onToggle}
            onSubmit={onCreatePayment}
          />
        </div>
      ) : null}
    </section>
  );
}
