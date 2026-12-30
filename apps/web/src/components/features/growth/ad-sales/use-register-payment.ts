"use client";

import { useMemo, useState } from "react";
import type { TelegramAdSale } from "@telegram-system/shared";
import type { Account } from "@/lib/api";
import { autoAllocatePayment, channelLocalDateKey, channelLocalTime, toNumber } from "@/lib/features/growth/telegram-ad-sales";
import { fitsMoneyColumn, sent } from "@/lib/features/growth/payment-money";
import { useDealText } from "../use-deal-text";
import type { PaymentDraft } from "./ad-sales-sale-detail-editors";
import { resolvePaymentTime } from "./payment-time";
import { forgetPendingReceipt, isRecorded, keepPendingReceipt, pendingAfterFailure, readPendingReceipt, wasRecorded } from "./pending-receipt";
import type { RegisterPaymentPayload } from "./register-payment-form";

/** The draft of a new payment: what is left of the deal, now, on the expected account or the first active one of its currency. */
export function useRegisterPayment({ sale, accounts, defaultCurrency, preferredAccountId, paymentTimezone, busy = false, onSubmit }: {
  sale: TelegramAdSale;
  accounts: Account[];
  defaultCurrency: string;
  /** The account the money was expected on. */
  preferredAccountId?: string;
  paymentTimezone: string;
  busy?: boolean;
  onSubmit: (payload: RegisterPaymentPayload) => Promise<void>;
}) {
  const { t } = useDealText();
  const matchingAccounts = accounts.filter((account) => account.currency === sale.settlementCurrency);
  const preferredAccount = matchingAccounts.find((account) => account.isActive && account.id === preferredAccountId) ??
    matchingAccounts.find((account) => account.isActive);
  // After money in another currency the server's remainder mixes the two, so nothing is suggested.
  const mixed = (sale.payments ?? []).some((item) => item.status !== "VOIDED" && item.currency !== sale.settlementCurrency);
  const initialAmount = mixed ? 0 : toNumber(
    sale.outstandingAmount || sale.totalAgreedAmount,
  );
  const draftOf = (sent: RegisterPaymentPayload | null): PaymentDraft => {
    const paidAt = sent ? new Date(sent.paidAt) : new Date();
    return {
      id: "new-payment",
      accountId: sent?.accountId ?? preferredAccount?.id ?? "",
      amount: sent ? String(sent.amount) : "",
      currency: sent?.currency ?? preferredAccount?.currency ?? defaultCurrency,
      paidDate: channelLocalDateKey(paidAt, paymentTimezone),
      paidTime: channelLocalTime(paidAt, paymentTimezone),
      notes: sent?.notes ?? "",
    };
  };
  // A payment sent without a clear answer comes back as it was sent, also in a card opened again. Until its outcome
  // is known nothing else can be sent: a corrected sum could be recorded next to it.
  const [unconfirmed, setUnconfirmed] = useState(() => readPendingReceipt(sale));
  const [draft, setDraft] = useState(() => draftOf(unconfirmed));
  // Until a sum is typed, the suggested one follows the deal.
  const [amountTyped, setAmountTyped] = useState(unconfirmed !== null);
  // The same for the account: the expected one may change while the form waits behind another screen.
  const [accountChosen, setAccountChosen] = useState(unconfirmed !== null);
  const payment = unconfirmed ? draftOf(unconfirmed) : {
    ...draft,
    ...(amountTyped ? {} : { amount: initialAmount ? String(initialAmount) : "" }),
    ...(accountChosen ? {} : { accountId: preferredAccount?.id ?? "", currency: preferredAccount?.currency ?? defaultCurrency }),
  };
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  // What is typed here is already paid.
  const startAnew = () => {
    setDraft(draftOf(null));
    setAmountTyped(false);
    setAccountChosen(false);
  };
  // The deal was read again and lists that payment.
  if (unconfirmed && isRecorded(sale, unconfirmed)) {
    setUnconfirmed(null);
    startAnew();
    setError("");
  }
  const amount = toNumber(payment.amount);
  const allocation = useMemo(
    () =>
      autoAllocatePayment({
        amount,
        // A cancelled ad takes no money: the server refuses it.
        placements: sale.placements.filter((placement) => placement.currency === sale.settlementCurrency &&
          (placement.publishedAt || placement.status !== "CANCELLED")).map((placement) => ({
          id: placement.id,
          agreedPrice: placement.agreedPrice,
          paidAllocatedAmount: placement.paidAllocatedAmount,
        })),
      }),
    [amount, sale.placements, sale.settlementCurrency],
  );
  const isBusy = busy || submitting;
  const incomplete = !matchingAccounts.some((account) => account.id === payment.accountId && account.isActive) ||
    payment.currency !== sale.settlementCurrency ||
    amount <= 0 ||
    !payment.paidDate ||
    !payment.paidTime;
  const newReceipt = (): RegisterPaymentPayload | undefined => {
    if (!payment.accountId) return;
    const paidAt = resolvePaymentTime(payment.paidDate, payment.paidTime, paymentTimezone);
    if (!paidAt) {
      setError(t("dealCard.payment.invalidTime"));
      return;
    }
    if (!fitsMoneyColumn(sent(amount))) {
      setError(t("dealCard.error.digits"));
      return;
    }
    return {
      accountId: payment.accountId,
      amount,
      currency: payment.currency,
      paidAt: paidAt.toISOString(),
      notes: payment.notes.trim() || undefined,
      allocations: allocation.allocations,
      idempotencyKey: crypto.randomUUID(),
    };
  };
  const submit = async () => {
    // Sent from another card meanwhile: it is shown first, not sent instead of what is on screen.
    const elsewhere = unconfirmed ? null : readPendingReceipt(sale);
    if (elsewhere) {
      setUnconfirmed(elsewhere);
      return;
    }
    const payload = unconfirmed ?? newReceipt();
    if (!payload) return;
    setSubmitting(true);
    setError("");
    const keep = (pending: RegisterPaymentPayload | null) => {
      if (pending) keepPendingReceipt(sale, pending);
      else forgetPendingReceipt(sale.id, payload);
      setUnconfirmed(pending);
    };
    try {
      // Written before the request: whatever happens to the card now, the repeat is the same payment.
      keep(payload);
      await onSubmit(payload);
      keep(null);
    } catch (cause) {
      keep(pendingAfterFailure(cause, unconfirmed, payload));
      if (wasRecorded(cause)) startAnew();
      setError(
        cause instanceof Error
          ? cause.message
          : t("dealCard.payment.error"),
      );
    } finally {
      setSubmitting(false);
    }
  };
  return {
    payment, amount, allocation, matchingAccounts, preferredAccount, isBusy, error, submit,
    blocked: isBusy || (!unconfirmed && incomplete),
    /** The fields show a sent payment and cannot be edited. */
    locked: unconfirmed !== null,
    unconfirmed: unconfirmed !== null && !isBusy,
    change: (patch: Partial<PaymentDraft>) => {
      if (unconfirmed) return;
      if (patch.amount !== undefined) setAmountTyped(true);
      if (patch.accountId !== undefined) setAccountChosen(true);
      setDraft((current) => ({ ...current, ...patch }));
    },
  };
}
