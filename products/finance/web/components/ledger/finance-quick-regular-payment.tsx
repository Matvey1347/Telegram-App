"use client";

import { useState } from "react";
import { isAxiosError } from "axios";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import type {
  ConsumerFinanceRegularPayment,
  ConsumerFinanceRegularPaymentConfirmation,
  ConsumerFinanceTransaction,
  ConsumerFinanceTransactionInput,
} from "@telegram-system/shared";
import { FormField, Select } from "@consumer-finance/web/components/ui";
import type { FinanceLocale } from "@consumer-finance/web/components/i18n/core";
import { financeTransactionsCopy } from "@consumer-finance/web/components/i18n/transactions";
import { consumerFinanceObligationsApi } from "@consumer-finance/web/lib/api/consumer-finance-obligations-api";
import { consumerFinanceKeys } from "@consumer-finance/web/lib/query/consumer-finance-query-keys";

import { FinanceRegularPaymentFutureAmount } from "@consumer-finance/web/components/obligations/finance-regular-payment-future-amount";
import { reconcileConsumerRegularPaymentPages } from "@consumer-finance/web/lib/cache/consumer-finance-obligations-cache";

const ACTIVE_FILTERS = { status: "ACTIVE", limit: 100 } as const;

/**
 * Entity picker for paying a regular payment from the quick-create modal.
 * The payment is chosen here; the editor confirms the occurrence directly.
 */
export function QuickRegularPaymentPicker({
  botId,
  locale,
  value,
  onChange,
}: {
  botId: string;
  locale: FinanceLocale;
  value: ConsumerFinanceRegularPayment | null;
  onChange: (payment: ConsumerFinanceRegularPayment | null) => void;
}) {
  const t = financeTransactionsCopy(locale);
  // Entries under regularPaymentsRoot are shared with the list screen, whose
  // cache reconciler expects InfiniteData, so this must be an infinite query.
  const payments = useInfiniteQuery({
    queryKey: consumerFinanceKeys.regularPayments(botId, ACTIVE_FILTERS),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      consumerFinanceObligationsApi.regularPayments(botId, {
        ...ACTIVE_FILTERS,
        cursor: pageParam,
      }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const items = payments.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <FormField className="col-span-2" label={t.regularPayment}>
      <Select
        uiLocale={locale}
        value={value?.id ?? ""}
        disabled={payments.isLoading}
        onChange={(event) =>
          onChange(items.find((item) => item.id === event.target.value) ?? null)
        }
      >
        <option value="">
          {payments.isLoading
            ? t.loadingRegularPayments
            : t.chooseRegularPayment}
        </option>
        {items.map((item) => (
          <option
            key={item.id}
            value={item.id}
            data-option-meta={`${item.amount} ${item.currency}`}
            data-icon-emoji={
              item.iconPresentation?.type === "unicode"
                ? item.iconPresentation.value
                : "🔁"
            }
          >
            {item.name}
          </option>
        ))}
      </Select>
      {payments.isError ? (
        <p className="mt-1 text-sm text-rose-300">
          {t.regularPaymentsLoadError}
        </p>
      ) : null}
      {payments.isSuccess && items.length === 0 ? (
        <p className="mt-1 text-xs text-neutral-400">{t.noRegularPayments}</p>
      ) : null}
    </FormField>
  );
}

export function confirmQuickRegularPayment(
  botId: string,
  payment: ConsumerFinanceRegularPayment,
  payload: Pick<
    ConsumerFinanceTransactionInput,
    "amount" | "accountId" | "description" | "occurredAt"
  >,
) {
  const { amount, accountId, description, occurredAt } = payload;
  return consumerFinanceObligationsApi.confirmRegularPayment(
    botId,
    payment.id,
    {
      expectedOccurrenceAt: payment.nextOccurrenceAt,
      expectedVersion: payment.version,
      amount,
      accountId,
      description,
      occurredAt,
    },
  );
}

export function quickRegularPaymentError(
  error: unknown,
  payingRegular = true,
  archivedAccount = false,
) {
  if (archivedAccount) return "regularPaymentAccountUnavailable";
  if (!error) return null;
  if (payingRegular && isAxiosError<{ message?: string; code?: string }>(error)) {
    if (error.response?.data?.code === "FINANCE_IMPORT_IN_PROGRESS")
      return "regularPaymentImportInProgress";
    if (error.response?.status === 409) return "regularPaymentConflict";
    if (
      error.response?.status === 404 &&
      error.response.data?.message === "Finance account not found"
    )
      return "regularPaymentAccountUnavailable";
  }
  return "transactionSaveError";
}

export function useQuickRegularPaymentResult(
  botId: string,
  locale: FinanceLocale,
  onSaved: (transaction: ConsumerFinanceTransaction) => void,
) {
  const client = useQueryClient();
  const [confirmation, setConfirmation] =
    useState<ConsumerFinanceRegularPaymentConfirmation | null>(null);

  function reconcile(payment: ConsumerFinanceRegularPayment) {
    reconcileConsumerRegularPaymentPages(client, botId, payment);
    void client.invalidateQueries({
      queryKey: consumerFinanceKeys.regularPaymentRevisions(botId, payment.id),
    });
  }

  return {
    refreshAfterConflict(error: unknown) {
      if (quickRegularPaymentError(error) !== "regularPaymentConflict")
        return false;
      void client.invalidateQueries({
        queryKey: consumerFinanceKeys.regularPaymentsRoot(botId),
      });
      return true;
    },
    complete(result: ConsumerFinanceRegularPaymentConfirmation) {
      reconcile(result.regularPayment);
      if (result.futureAmountUpdateRequired) setConfirmation(result);
      else onSaved(result.transaction);
    },
    prompt: confirmation ? (
      <FinanceRegularPaymentFutureAmount
        botId={botId}
        confirmation={confirmation}
        locale={locale}
        onApplied={reconcile}
        onClose={() => {
          setConfirmation(null);
          onSaved(confirmation.transaction);
        }}
      />
    ) : null,
  };
}
