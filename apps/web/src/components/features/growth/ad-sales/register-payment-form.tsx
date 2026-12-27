"use client";

import { currencyLabel, withCurrency } from "@/lib/features/finance/currency-label";
import type { TelegramAdSale } from "@telegram-system/shared";
import { Button } from "@/components/ui/primitives";
import type { Account } from "@/lib/api";
import { useDealText } from "../use-deal-text";
import { PaymentEditor } from "./ad-sales-sale-detail-editors";
import { useRegisterPayment } from "./use-register-payment";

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
  preferredAccountId,
  paymentTimezone = sale.placements[0]?.timezone ?? "UTC",
  onCancel,
  onSubmit,
  busy = false,
}: {
  sale: TelegramAdSale;
  accounts: Account[];
  defaultCurrency: string;
  /** The account the money was expected on; the form starts with it. */
  preferredAccountId?: string;
  paymentTimezone?: string;
  onCancel: () => void;
  onSubmit: (payload: RegisterPaymentPayload) => Promise<void>;
  busy?: boolean;
}) {
  const { t } = useDealText();
  const { payment, allocation, matchingAccounts, preferredAccount, isBusy, blocked, error, submit, change, locked, unconfirmed } =
    useRegisterPayment({ sale, accounts, defaultCurrency, preferredAccountId, paymentTimezone, busy, onSubmit });

  return (
    <div className="space-y-4">
      <p className="text-xs text-neutral-400">{t("dealCard.finance.timeHint", { timezone: paymentTimezone })}</p>
      {!preferredAccount && <p className="text-sm text-amber-300" role="status">{t("dealCard.payment.noAccount", { currency: currencyLabel(sale.settlementCurrency) })}</p>}
      <fieldset className="contents" disabled={locked}>
        <PaymentEditor
          payment={payment}
          accounts={matchingAccounts}
          onChange={change}
        />
      </fieldset>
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
          {t("dealCard.payment.unallocated", { amount: withCurrency(allocation.unallocatedAmount, payment.currency) })}
        </p>
      ) : null}
      {unconfirmed ? <p role="status" className="text-sm text-amber-300">{t("dealCard.payment.unconfirmed")}</p> : null}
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
          disabled={blocked}
          onClick={submit}
        >
          {isBusy ? t("dealCard.payment.saving") : t("dealCard.payment.submit")}
        </Button>
      </div>
    </div>
  );
}
