"use client";

import { useRef } from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import type {
  ConsumerFinanceInvestment,
  ConsumerFinanceTransaction,
} from "@telegram-system/shared";
import { FormField, Select } from "@consumer-finance/web/components/ui";
import type { FinanceLocale } from "@consumer-finance/web/components/i18n/core";
import { financeTransactionsCopy } from "@consumer-finance/web/components/i18n/transactions";
import { consumerFinanceInvestmentsApi } from "@consumer-finance/web/lib/api/consumer-finance-investments-api";
import { consumerFinanceRequestId } from "@consumer-finance/web/lib/assets/consumer-finance-assets";
import {
  invalidateConsumerAssetDerivations,
  patchInvestmentMutation,
} from "@consumer-finance/web/lib/cache/consumer-finance-assets-cache";
import { consumerFinanceKeys } from "@consumer-finance/web/lib/query/consumer-finance-query-keys";

const ACTIVE_FILTERS = { status: "ACTIVE", limit: 100 } as const;

/** Picks the investment that a quick-create expense contributes to. */
export function QuickInvestmentPicker({
  botId,
  locale,
  value,
  onChange,
}: {
  botId: string;
  locale: FinanceLocale;
  value: ConsumerFinanceInvestment | null;
  onChange: (investment: ConsumerFinanceInvestment | null) => void;
}) {
  const t = financeTransactionsCopy(locale);
  // The key is shared with the investments screen, whose cache patchers expect
  // InfiniteData, so this must be an infinite query too.
  const investments = useInfiniteQuery({
    queryKey: consumerFinanceKeys.investments(botId, ACTIVE_FILTERS),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      consumerFinanceInvestmentsApi.list(botId, {
        ...ACTIVE_FILTERS,
        cursor: pageParam,
      }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const items = investments.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <FormField className="col-span-2" label={t.investment}>
      <Select
        uiLocale={locale}
        value={value?.id ?? ""}
        disabled={investments.isLoading}
        onChange={(event) =>
          onChange(items.find((item) => item.id === event.target.value) ?? null)
        }
      >
        <option value="">
          {investments.isLoading ? t.loadingInvestments : t.chooseInvestment}
        </option>
        {items.map((item) => (
          <option
            key={item.id}
            value={item.id}
            data-option-meta={item.currency}
            data-icon-emoji={item.customTypeEmoji || "📈"}
          >
            {item.name}
          </option>
        ))}
      </Select>
      {investments.isError ? (
        <p className="mt-1 text-sm text-rose-300">{t.investmentsLoadError}</p>
      ) : null}
      {investments.isSuccess && items.length === 0 ? (
        <p className="mt-1 text-xs text-neutral-400">{t.noInvestments}</p>
      ) : null}
    </FormField>
  );
}

type ContributionValues = {
  accountId: string;
  amount: string;
  occurredAt: string;
  note?: string;
};

/** Records a contribution; a retry of identical values reuses one idempotency key. */
export function useQuickInvestmentContribution(botId: string) {
  const client = useQueryClient();
  const attempt = useRef<{ fingerprint: string; key: string } | null>(null);
  return async (
    investment: ConsumerFinanceInvestment,
    values: ContributionValues,
  ): Promise<ConsumerFinanceTransaction> => {
    const fingerprint = JSON.stringify({ id: investment.id, values });
    if (attempt.current?.fingerprint !== fingerprint)
      attempt.current = {
        fingerprint,
        key: consumerFinanceRequestId("investment-contribution"),
      };
    const result = await consumerFinanceInvestmentsApi.addCashFlow(
      botId,
      investment.id,
      { kind: "CONTRIBUTION", ...values, idempotencyKey: attempt.current.key },
    );
    attempt.current = null;
    patchInvestmentMutation(client, botId, result);
    invalidateConsumerAssetDerivations(client, botId);
    if (!result.transaction)
      throw new Error("Contribution transaction missing");
    return result.transaction;
  };
}
