"use client";

import Link from "@/components/navigation/link";
import type { QueryClient } from "@tanstack/react-query";
import { accountKeys } from "@/lib/query-keys";
import { invalidateTelegramAdSaleReads } from "@/lib/features/growth/telegram-ad-sales-query";
import { invalidateFinanceDashboardSummary } from "@/lib/features/finance/finance-dashboard-cache";
import { useId, useState } from "react";
import type { Transaction } from "@/lib/api";
import rowTexts from "@/i18n/locales/en/workspace-roles";
import { interpolateTranslation, type TranslationValues } from "@/i18n/types";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { formatDate } from "@/lib/date-format";
import { DisplayMoneyAmount } from "@/components/ui/display-money-amount";
import { Button, FormField, Input, Modal } from "@/components/ui/primitives";
import { useUiText } from "@/i18n/ui-text";

type LinkedPayment = NonNullable<Transaction["adSalePayment"]>;

export function refreshLinkedAdSaleTransaction(client: QueryClient, saleId: string) {
  return Promise.all([
    client.invalidateQueries({ queryKey: accountKeys.transactions() }),
    invalidateTelegramAdSaleReads(client, { saleId }),
    invalidateFinanceDashboardSummary(client),
  ]);
}

export function linkedAdSaleHref(payment: LinkedPayment) {
  return `/ad-sales/sales?${new URLSearchParams({ saleId: payment.saleId })}`;
}

export function linkedAdSaleEditable(payment: LinkedPayment) {
  return payment.kind === "payment" && payment.status === "ACTIVE";
}

export function paymentNeedsReview(payment: LinkedPayment, ledgerDate: string) {
  return payment.kind === "payment" && Date.parse(ledgerDate) !== Date.parse(payment.paidAt);
}

function allocationDates(payment: LinkedPayment, timezone?: string, locale?: string) {
  return [...new Set(payment.allocations
    .filter((allocation) => allocation.recognized)
    .map((allocation) => formatDate(allocation.date, locale, timezone)))];
}

export function LinkedAdSaleDateSummary({ transaction, timezone }: {
  transaction: Transaction;
  timezone?: string;
}) {
  const i18n = useOptionalI18n();
  const text = (key: keyof typeof rowTexts, values?: TranslationValues) =>
    i18n ? i18n.t(key, values) : interpolateTranslation(rowTexts[key], values);
  const payment = transaction.adSalePayment;
  if (!payment) return null;
  const day = (value: string) => formatDate(value, i18n?.locale, timezone);
  const dates = payment.externalCashDateRecognition
    ? [day(payment.paidAt)]
    : allocationDates(payment, timezone, i18n?.locale);
  const active = linkedAdSaleEditable(payment);
  const ledgerDateDiffers = paymentNeedsReview(payment, transaction.date);
  return (
    <div className="mt-1 space-y-0.5 text-xs text-neutral-400">
      <Link href={linkedAdSaleHref(payment)} className="block break-words text-sky-300 hover:underline">
        {payment.saleTitle}
      </Link>
      <p className="break-words">
        {active
          ? dates.length > 0
            ? text("common.financeRow.revenue", { dates: dates.join(", ") })
            : text("common.financeRow.noRevenue")
          : text(payment.kind === "reversal" ? "common.financeRow.reversal" : "common.financeRow.voided")}
      </p>
      <p>
        {text(payment.kind === "reversal" ? "common.financeRow.reversed" : "common.financeRow.paid")}: {day(payment.kind === "reversal" ? transaction.date : payment.paidAt)}
        {active && payment.allocations.some((allocation) => allocation.recognized && !allocation.confirmed) ? ` · ${text("common.financeRow.scheduled")}` : ""}
        {active && payment.unallocatedAmount > 0 ? ` · ${text("common.financeRow.unrecognized")}` : ""}
      </p>
      {ledgerDateDiffers && <p className="text-amber-300">{text("common.financeRow.ledger", { date: day(transaction.date) })}</p>}
    </div>
  );
}

export function LinkedAdSaleTransactionModal({ transaction, timezone, onClose, onSubmit, saving }: {
  transaction: Transaction & { adSalePayment: LinkedPayment };
  timezone?: string;
  onClose: () => void;
  onSubmit: (values: { description: string; expectedUpdatedAt: string }) => void;
  saving?: boolean;
}) {
  const tx = useUiText();
  const i18n = useOptionalI18n();
  const payment = transaction.adSalePayment;
  const editable = linkedAdSaleEditable(payment);
  const [description, setDescription] = useState(transaction.description ?? "");
  const formId = useId();

  return (
    <Modal
      open
      onClose={onClose}
      title={editable ? tx("Edit transaction") : tx("Transaction details")}
      size="sm"
      loading={saving}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>{tx("Close")}</Button>
          {editable && <Button type="submit" form={formId} loading={saving}>{tx("Save")}</Button>}
        </div>
      }
    >
      <form id={formId} className="space-y-4" onSubmit={(event) => {
        event.preventDefault();
        if (editable && !saving) onSubmit({ description, expectedUpdatedAt: payment.updatedAt });
      }}>
        <div className="space-y-1 rounded-xl border border-neutral-800 bg-neutral-950 p-3">
          <p className="text-xs text-neutral-400">{tx("Linked advertising deal")}</p>
          <Link href={linkedAdSaleHref(payment)} className="block break-words font-medium text-sky-300 hover:underline">
            {payment.saleTitle}
          </Link>
          <p className="text-sm text-neutral-300">
            {payment.kind === "reversal" ? tx("Payment reversal") : payment.status === "VOIDED" ? tx("Voided payment") : tx("Active payment")}
          </p>
          <dl className="mt-2 grid grid-cols-2 gap-2 text-xs">
            <dt className="text-neutral-400">{tx("Amount")}</dt>
            <dd className="text-right tabular-nums">
              <DisplayMoneyAmount compact={false} money={transaction.displayAmount ?? { amount: String(transaction.amount), currency: transaction.currency }} />
            </dd>
            <dt className="text-neutral-400">{tx("Account")}</dt>
            <dd className="break-words text-right">{transaction.account?.name ?? "—"}</dd>
            <dt className="text-neutral-400">{tx("Payment date")}</dt>
            <dd className="text-right">{formatDate(payment.paidAt, i18n?.locale, timezone)}</dd>
            {paymentNeedsReview(payment, transaction.date) && <>
              <dt className="text-amber-300">{tx("Ledger date · Requires review")}</dt>
              <dd className="text-right text-amber-300">{formatDate(transaction.date, i18n?.locale, timezone)}</dd>
            </>}
            {payment.kind === "reversal" && <>
              <dt className="text-neutral-400">{tx("Reversal date")}</dt>
              <dd className="text-right">{formatDate(transaction.date, i18n?.locale, timezone)}</dd>
            </>}
          </dl>
        </div>
        <section aria-label={tx("Advertising revenue dates")} className="space-y-2">
          <h3 className="text-sm font-medium">{tx("Advertising revenue dates")}</h3>
          {payment.allocations.length ? (
            <ul className="divide-y divide-neutral-800 rounded-xl border border-neutral-800">
              {payment.allocations.map((allocation) => (
                <li key={allocation.placementId} className="flex flex-wrap items-start justify-between gap-2 p-3 text-sm">
                  <div className="min-w-0">
                    <p className="break-words font-medium">{allocation.channelTitle}</p>
                    <p className="text-xs text-neutral-400">
                      {formatDate(allocation.date, i18n?.locale, timezone)} · {
                        !editable || !allocation.recognized ? tx("Not recognized") : allocation.confirmed ? tx("Published") : (i18n ? i18n.t("crmSales.scheduled") : tx("Scheduled"))
                      }
                    </p>
                  </div>
                  <span className="shrink-0 tabular-nums">
                    <DisplayMoneyAmount compact={false} money={allocation.displayAmount ?? { amount: String(allocation.amount), currency: allocation.currency }} />
                  </span>
                </li>
              ))}
            </ul>
          ) : payment.externalCashDateRecognition && editable ? (
            <p className="text-sm text-neutral-400">{tx("External advertising: recognized on the actual payment date, without channel allocations.")}</p>
          ) : <p className="text-sm text-neutral-400">{tx("No allocated placements.")}</p>}
          {payment.unallocatedAmount > 0 && (
            <p className="text-xs text-amber-300">{tx("Unrecognized cash:")}{" "}
              <DisplayMoneyAmount compact={false} money={payment.displayUnallocatedAmount ?? { amount: String(payment.unallocatedAmount), currency: transaction.currency }} />
              {". "}{tx("Includes unallocated or excluded amounts; not recognized as advertising revenue.")}
            </p>
          )}
        </section>
        <FormField label={tx("Description")}>
          <Input value={description} onChange={(event) => setDescription(event.target.value)} readOnly={!editable} aria-label={tx("Description")} />
        </FormField>
        <p className="text-xs text-neutral-400">
          {editable
            ? tx("Edit the description here. Change the amount, account, payment date, allocations, or remove this payment through the linked deal.")
            : tx("This transaction is read-only. Its payment history is available in the linked deal.")}
        </p>
      </form>
    </Modal>
  );
}
