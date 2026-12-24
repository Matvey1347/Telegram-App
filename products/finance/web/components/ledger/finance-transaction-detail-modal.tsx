"use client";

import { useQuery } from "@tanstack/react-query";
import type { ConsumerFinanceTransaction } from "@telegram-system/shared";
import { Button, ErrorState, LoadingState, Modal } from "@consumer-finance/web/components/ui";
import { consumerFinanceApi } from "@consumer-finance/web/lib/api/consumer-finance-api";
import { formatMoney } from "@consumer-finance/web/lib/formatters/consumer-finance-money";
import { consumerFinanceKeys } from "@consumer-finance/web/lib/query/consumer-finance-query-keys";
import { type FinanceLocale } from "@consumer-finance/web/components/i18n/core";
import { financeTransactionsCopy } from "@consumer-finance/web/components/i18n/transactions";
import { localizeFinanceCategory } from "@consumer-finance/web/components/catalog/finance-category-i18n";

export function FinanceTransactionDetailModal({
  botId,
  transaction,
  locale,
  onClose,
}: {
  botId: string;
  transaction: ConsumerFinanceTransaction | null;
  locale: FinanceLocale;
  onClose: () => void;
}) {
  const t = financeTransactionsCopy(locale);
  const detail = useQuery({
    queryKey: consumerFinanceKeys.transaction(botId, transaction?.id ?? ""),
    queryFn: () => consumerFinanceApi.transaction(botId, transaction!.id),
    enabled: !!transaction,
  });
  return (
    <Modal
      open={!!transaction}
      onClose={onClose}
      title={transaction?.debtSettlementDebtId ? t.debtSettlementDetails : t.transactionDetails}
      closeLabel={t.close}
    >
      {detail.isLoading ? (
        <LoadingState text={t.loading} />
      ) : detail.isError ? (
        <div className="space-y-3">
          <ErrorState text={t.receiptItemsLoadError} />
          <Button variant="secondary" onClick={() => detail.refetch()}>
            {t.retry}
          </Button>
        </div>
      ) : detail.data ? (
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-3 border-b border-neutral-800 pb-3">
            <div className="min-w-0">
              <p className="truncate font-medium">
                {detail.data.merchantDisplay ||
                  detail.data.description ||
                  (detail.data.purpose === "INVESTMENT_CONTRIBUTION"
                    ? t.investmentContribution
                    : detail.data.purpose === "INVESTMENT_RETURN"
                      ? t.investmentReturn
                      : t.receipt)}
              </p>
              <p className="mt-1 text-xs text-neutral-500">
                {detail.data.account?.name ?? t.accountFallback}
                {detail.data.category
                  ? ` · ${localizeFinanceCategory(detail.data.category.name, detail.data.category.key, locale)}`
                  : ""}
              </p>
            </div>
            <strong>
              {formatMoney(detail.data.amount, detail.data.currency, "symbol")}
            </strong>
          </div>
          {detail.data.debtSettlementDebtId ? (
            <p className="text-sm text-neutral-400">{t.protectedDebtSettlement}</p>
          ) : null}
          {detail.data.sharedParticipants?.length ? (
            <dl className="grid grid-cols-[1fr_auto] gap-2 text-sm">
              <dt>{t.economicAmount}</dt>
              <dd>{formatMoney(detail.data.economicAmount ?? detail.data.amount, detail.data.currency, "symbol")}</dd>
              {detail.data.refunds?.map(refund => (
                <div key={refund.id} className="col-span-2 grid grid-cols-subgrid">
                  <dt>{refund.name} · {refund.accountName}</dt>
                  <dd>{formatMoney(refund.amount, refund.currency, "symbol")}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          {!detail.data.debtSettlementDebtId || detail.data.items.length > 0 ? <section aria-label={t.items}>
            <h4 className="text-sm font-medium">{t.items}</h4>
            {detail.data.items.length ? (
              <div className="mt-2 divide-y divide-neutral-800">
                {detail.data.items.map((item) => (
                  <div key={item.id} className="py-2 text-sm">
                    <div className="flex justify-between gap-3">
                      <span className="min-w-0 break-words">
                        {item.displayName}
                      </span>
                      <strong className="shrink-0">
                        {formatMoney(item.totalAmount, item.currency, "symbol")}
                      </strong>
                    </div>
                    <p className="mt-1 text-xs text-neutral-500">
                      {item.quantity ? `${t.quantity}: ${item.quantity}` : null}
                      {item.quantity && item.unitPrice ? " · " : null}
                      {item.unitPrice
                        ? `${t.unitPrice}: ${formatMoney(item.unitPrice, item.currency, "symbol")}`
                        : null}
                      {item.category
                        ? ` · ${localizeFinanceCategory(item.category.name, item.category.key, locale)}`
                        : ""}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-2 text-sm text-neutral-400">{t.noLineItems}</p>
            )}
          </section> : null}
        </div>
      ) : null}
    </Modal>
  );
}
