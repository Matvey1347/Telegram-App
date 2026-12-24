"use client";

import { useMemo, useState } from "react";
import type { TelegramAdSale } from "@telegram-system/shared";
import { Button } from "@/components/ui/primitives";
import type { Account } from "@/lib/api";
import {
  autoAllocatePayment,
  channelLocalDateKey,
  channelLocalTime,
  toNumber,
} from "@/lib/features/growth/telegram-ad-sales";
import { fitsMoneyColumn, sent } from "@/lib/features/growth/payment-money";
import { useDealText } from "../use-deal-text";
import { resolvePaymentTime } from "./payment-time";
import {
  PaymentEditor,
  type PaymentDraft,
} from "./ad-sales-sale-detail-editors";

export type RegisterPaymentPayload = {
  accountId: string;
  amount: number;
  currency: string;
  paidAt: string;
  notes?: string;
  allocations: Array<{ placementId: string; amount: number }>;
  idempotencyKey: string;
};

export function RegisterPaymentForm({
  sale,
  accounts,
  defaultCurrency,
  paymentTimezone = sale.placements[0]?.timezone ?? "UTC",
  onCancel,
  onSubmit,
  busy = false,
}: {
  sale: TelegramAdSale;
  accounts: Account[];
  defaultCurrency: string;
  paymentTimezone?: string;
  onCancel: () => void;
  onSubmit: (payload: RegisterPaymentPayload) => Promise<void>;
  busy?: boolean;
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
  const [idempotencyKey] = useState(() => crypto.randomUUID());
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

  return (
    <div className="space-y-4">
      <p className="text-xs text-neutral-400">{t("dealCard.finance.timeHint", { timezone: paymentTimezone })}</p>
      {!preferredAccount && <p className="text-sm text-amber-300" role="status">{t("dealCard.payment.noAccount", { currency: sale.settlementCurrency })}</p>}
      <PaymentEditor
        payment={payment}
        accounts={matchingAccounts}
        onChange={(patch) =>
          setPayment((current) => ({ ...current, ...patch }))
        }
      />
      <div className="rounded-lg border border-sky-900/60 bg-sky-950/25 px-3 py-2.5 text-sm text-sky-100">
        {t("dealCard.payment.split")}
        {allocation.allocations.length ? (
          <span className="ml-1 text-sky-300">
            {t(allocation.allocations.length === 1 ? "dealCard.payment.coveredOne" : "dealCard.payment.coveredMany", { count: allocation.allocations.length })}
          </span>
        ) : null}
      </div>
      {allocation.unallocatedAmount !== "0" ? (
        <p className="text-sm text-sky-300">
          {t("dealCard.payment.unallocated", { amount: `${allocation.unallocatedAmount} ${payment.currency}` })}
        </p>
      ) : null}
      {error ? <p className="text-sm text-rose-300">{error}</p> : null}
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="secondary"
          onClick={onCancel}
          disabled={isBusy}
        >
          {t("dealCard.payment.cancel")}
        </Button>
        <Button
          type="button"
          disabled={
            isBusy ||
            !matchingAccounts.some((account) => account.id === payment.accountId && account.isActive) ||
            payment.currency !== sale.settlementCurrency ||
            amount <= 0 ||
            !payment.paidDate ||
            !payment.paidTime
          }
          onClick={async () => {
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
          }}
        >
          {isBusy ? t("dealCard.payment.saving") : t("dealCard.payment.submit")}
        </Button>
      </div>
    </div>
  );
}
