"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import type { ConsumerFinanceRegularPayment } from "@telegram-system/shared";
import { FormField, Select } from "@consumer-finance/web/components/ui";
import type { FinanceLocale } from "@consumer-finance/web/components/i18n/core";
import { financeTransactionsCopy } from "@consumer-finance/web/components/i18n/transactions";
import { consumerFinanceObligationsApi } from "@consumer-finance/web/lib/api/consumer-finance-obligations-api";
import { consumerFinanceKeys } from "@consumer-finance/web/lib/query/consumer-finance-query-keys";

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
          {payments.isLoading ? t.loadingRegularPayments : t.chooseRegularPayment}
        </option>
        {items.map((item) => (
          <option key={item.id} value={item.id} data-option-meta={`${item.amount} ${item.currency}`}>
            {item.name}
          </option>
        ))}
      </Select>
      {payments.isError ? (
        <p className="mt-1 text-sm text-rose-300">{t.regularPaymentsLoadError}</p>
      ) : null}
      {payments.isSuccess && items.length === 0 ? (
        <p className="mt-1 text-xs text-neutral-400">{t.noRegularPayments}</p>
      ) : null}
    </FormField>
  );
}
