"use client";

import { useMemo, useState } from "react";
import type { TelegramAdSale } from "@telegram-system/shared";
import type { Account } from "@/lib/api";
import { autoAllocatePayment, channelLocalDateKey, channelLocalTime, toNumber } from "@/lib/features/growth/telegram-ad-sales";
import { fitsMoneyColumn, sent } from "@/lib/features/growth/payment-money";
import { useDealText } from "../use-deal-text";
import type { PaymentDraft } from "./ad-sales-sale-detail-editors";
import { resolvePaymentTime } from "./payment-time";
import type { RegisterPaymentPayload } from "./register-payment-form";

/** The draft of a new payment: what is left of the deal, now, on the first active account of its currency. */
export function useRegisterPayment({ sale, accounts, defaultCurrency, paymentTimezone, busy = false, idempotencyKey: sharedKey, onSubmit }: {
  sale: TelegramAdSale;
  accounts: Account[];
  defaultCurrency: string;
  paymentTimezone: string;
  busy?: boolean;
  /** Kept by the parent, so a form closed after a lost answer and opened again cannot pay twice. */
  idempotencyKey?: string;
  onSubmit: (payload: RegisterPaymentPayload) => Promise<void>;
}) {
  const { t } = useDealText();
  const matchingAccounts = accounts.filter((account) => account.currency === sale.settlementCurrency);
  const preferredAccount = matchingAccounts.find((account) => account.isActive);
  const initialAmount = toNumber(
    sale.outstandingAmount || sale.totalAgreedAmount,
  );
  const now = new Date();
  const [payment, setPayment] = useState<PaymentDraft>({
    id: "new-payment",
    accountId: preferredAccount?.id ?? "",
    amount: initialAmount ? String(initialAmount) : "",
    currency: preferredAccount?.currency ?? defaultCurrency,
    paidDate: channelLocalDateKey(now, paymentTimezone),
    paidTime: channelLocalTime(now, paymentTimezone),
    notes: "",
  });
  const [ownKey] = useState(() => crypto.randomUUID());
  const idempotencyKey = sharedKey ?? ownKey;
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const amount = toNumber(payment.amount);
  const allocation = useMemo(
    () =>
      autoAllocatePayment({
        amount,
        placements: sale.placements.filter((placement) => placement.currency === sale.settlementCurrency).map((placement) => ({
          id: placement.id,
          agreedPrice: placement.agreedPrice,
          paidAllocatedAmount: placement.paidAllocatedAmount,
        })),
      }),
    [amount, sale.placements, sale.settlementCurrency],
  );
  const isBusy = busy || submitting;
  const blocked = isBusy ||
    !matchingAccounts.some((account) => account.id === payment.accountId && account.isActive) ||
    payment.currency !== sale.settlementCurrency ||
    amount <= 0 ||
    !payment.paidDate ||
    !payment.paidTime;
  const submit = async () => {
    const paidAt = resolvePaymentTime(payment.paidDate, payment.paidTime, paymentTimezone);
    if (!paidAt) {
      setError(t("dealCard.payment.invalidTime"));
      return;
    }
    if (!fitsMoneyColumn(sent(amount))) {
      setError(t("dealCard.error.digits"));
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      await onSubmit({
        idempotencyKey,
        accountId: payment.accountId,
        amount,
        currency: payment.currency,
        paidAt: paidAt.toISOString(),
        notes: payment.notes.trim() || undefined,
        allocations: allocation.allocations,
      });
    } catch (cause) {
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
    payment, amount, allocation, matchingAccounts, preferredAccount, isBusy, blocked, error, submit,
    change: (patch: Partial<PaymentDraft>) => setPayment((current) => ({ ...current, ...patch })),
  };
}
