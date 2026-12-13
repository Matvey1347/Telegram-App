"use client";

import { useState } from "react";
import type { ConsumerFinanceDebt } from "@telegram-system/shared";
import { Button, ErrorState, FormField, LoadingState, Modal, Select } from "@consumer-finance/web/components/ui";
import type { FinanceLocale } from "@consumer-finance/web/components/i18n/core";
import { financeDebtsCopy } from "@consumer-finance/web/components/i18n/debts";

type DebtCreateMode = "NEW" | "SETTLE";

export function FinanceDebtCreateModal({
  debts,
  locale,
  onClose,
  onCreateNew,
  onSettle,
  onChooseSettlement,
  loading,
  loadError,
  onRetry,
  onLoadMore,
  loadingMore,
  pendingSettlement,
  retryingSettlement,
  settlementFailed,
  onRetrySettlement,
}: {
  debts: ConsumerFinanceDebt[];
  locale: FinanceLocale;
  onClose: () => void;
  onCreateNew: () => void;
  onSettle: (debt: ConsumerFinanceDebt) => void;
  onChooseSettlement: () => void;
  loading: boolean;
  loadError: boolean;
  onRetry: () => void;
  onLoadMore?: () => void;
  loadingMore: boolean;
  pendingSettlement: { amount: string; settlementDate: string } | null;
  retryingSettlement: boolean;
  settlementFailed: boolean;
  onRetrySettlement: () => void;
}) {
  const t = financeDebtsCopy(locale);
  const [mode, setMode] = useState<DebtCreateMode>("NEW");
  const [debtId, setDebtId] = useState("");
  const selectedDebt = debts.find((debt) => debt.id === debtId);

  return (
    <Modal open onClose={() => { if (!retryingSettlement) onClose(); }} closeLabel={t.close} title={t.addDebt}>
      <div className="space-y-3">
        {settlementFailed ? <ErrorState text={t.debtSettleError} /> : null}
        <FormField label={t.debtModalAction}>
          <Select
            uiLocale={locale}
            value={mode}
            disabled={retryingSettlement}
            onChange={(event) => {
              const nextMode = event.target.value as DebtCreateMode;
              setMode(nextMode);
              if (nextMode === "SETTLE") onChooseSettlement();
            }}
          >
            <option value="NEW">{t.newDebtAction}</option>
            <option value="SETTLE">{t.settleExistingDebtAction}</option>
          </Select>
        </FormField>
        {mode === "SETTLE" ? (
          <>
            <p className="text-sm text-neutral-400">{t.settleFromAddHelp}</p>
            <FormField label={t.selectedDebt}>
              <Select
                uiLocale={locale}
                value={debtId}
                disabled={Boolean(pendingSettlement) || loading || loadError}
                onChange={(event) => setDebtId(event.target.value)}
              >
                <option value="">{t.chooseDebt}</option>
                {debts.map((debt) => (
                  <option key={debt.id} value={debt.id}>
                    {debt.name} · {debt.amount} {debt.currency}
                  </option>
                ))}
              </Select>
            </FormField>
            {pendingSettlement ? (
              <>
                <ErrorState text={t.pendingSettlement} />
                <p className="text-sm text-neutral-300">
                  {pendingSettlement.amount} · {pendingSettlement.settlementDate}
                </p>
                <Button disabled={retryingSettlement} onClick={onRetrySettlement}>
                  {retryingSettlement ? t.saving : t.retrySettlement}
                </Button>
              </>
            ) : loading ? (
              <LoadingState text={t.loadingDebts} />
            ) : loadError ? (
              <>
                <ErrorState text={t.debtLoadError} />
                <Button onClick={onRetry}>{t.retry}</Button>
              </>
            ) : !debts.length ? (
              <p className="text-sm text-neutral-400">{t.noOpenDebts}</p>
            ) : null}
            {onLoadMore && !pendingSettlement ? (
              <Button variant="secondary" disabled={loadingMore} onClick={onLoadMore}>
                {loadingMore ? t.loading : t.loadMore}
              </Button>
            ) : null}
          </>
        ) : (
          <p className="text-sm text-neutral-400">{t.newDebtHelp}</p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="cancel" disabled={retryingSettlement} onClick={onClose}>
            {t.cancel}
          </Button>
          <Button
            disabled={retryingSettlement || (mode === "SETTLE" && (!selectedDebt || loadError))}
            onClick={() => {
              if (mode === "NEW") onCreateNew();
              else if (selectedDebt) onSettle(selectedDebt);
            }}
          >
            {mode === "NEW" ? t.continueToDebt : t.createTransaction}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
