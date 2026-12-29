"use client";

import { normalizePositiveFinanceAmount } from "@consumer-finance/web/lib/finance-money-input";
import { useEffect, useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ConsumerFinanceDebt } from "@telegram-system/shared";
import {
  Button,
  DateInput,
  ErrorState,
  FormField,
  Input,
  Modal,
  Select,
} from "@consumer-finance/web/components/ui";
import type { FinanceLocale } from "@consumer-finance/web/components/i18n/core";
import { financeDebtsCopy } from "@consumer-finance/web/components/i18n/debts";
import { financeAccountSelectEmoji } from "@consumer-finance/web/components/accounts/finance-account-select-icon";
import { consumerFinanceLedgerApi } from "@consumer-finance/web/lib/api/consumer-finance-ledger-api";
import type {
  DebtSettlementCommand,
  DebtSettlementIntent,
} from "@consumer-finance/web/lib/obligations/debt-settlement-command";
import { consumerFinanceKeys } from "@consumer-finance/web/lib/query/consumer-finance-query-keys";

export function FinanceDebtSettlementModal({
  debt: initialDebt,
  botId,
  locale,
  onClose,
  onCreate,
  openDebts: availableDebts,
  command,
  pending,
  pendingMessage,
}: {
  debt: ConsumerFinanceDebt;
  botId: string;
  locale: FinanceLocale;
  onClose: () => void;
  onCreate: (intent: DebtSettlementIntent | null) => Promise<unknown>;
  openDebts: ConsumerFinanceDebt[];
  command: DebtSettlementCommand | null;
  pending: boolean;
  pendingMessage?: string;
}) {
  const t = financeDebtsCopy(locale);
  const formId = useId();
  const accounts = useQuery({
    queryKey: consumerFinanceKeys.accounts(botId),
    queryFn: () => consumerFinanceLedgerApi.accounts(botId),
  });
  const openDebts = availableDebts.some((item) => item.id === initialDebt.id)
    ? availableDebts
    : [initialDebt, ...availableDebts];
  const [debtId, setDebtId] = useState(initialDebt.id);
  const debt =
    openDebts.find((candidate) => candidate.id === debtId) ?? initialDebt;
  const accountOptions = (accounts.data ?? []).filter(
    (account) => !account.archivedAt && account.currency === debt.currency,
  );
  const [accountId, setAccountId] = useState(debt.accountId);
  const selectedAccountId = accountOptions.some(
    (account) => account.id === accountId,
  )
    ? accountId
    : (accountOptions[0]?.id ?? "");
  const selectedAccount = accountOptions.find(
    (account) => account.id === selectedAccountId,
  );
  const [amount, setAmount] = useState(debt.amount);
  const normalizedAmount = normalizePositiveFinanceAmount(amount);
  const amountError =
    amount && !normalizedAmount ? t.invalidPositiveAmount : undefined;
  const [settlementDate, setSettlementDate] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  useEffect(() => {
    if (command) return;
    setAccountId(debt.accountId);
    setAmount(debt.amount);
  }, [command, debt.accountId, debt.amount, debt.id]);
  const valid =
    !accounts.isLoading &&
    !accounts.isError &&
    !!selectedAccountId &&
    !!settlementDate;
  const submit = async (intent: DebtSettlementIntent | null) => {
    if (pending) return;
    try {
      await onCreate(intent);
      onClose();
    } catch {
      // The parent reports the failure through a toast; the modal stays open.
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      closeLabel={t.close}
      loading={pending}
      title={t.createSettlement}
      footer={
        command ? (
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="cancel"
              disabled={pending}
              onClick={onClose}
            >
              {t.cancel}
            </Button>
            <Button
              loading={pending}
              disabled={pending}
              onClick={() => void submit(null)}
            >
              {pending ? t.saving : t.retrySettlement}
            </Button>
          </div>
        ) : (
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="cancel"
              disabled={pending}
              onClick={onClose}
            >
              {t.cancel}
            </Button>
            <Button
              type="submit"
              form={formId}
              loading={pending}
              disabled={pending || !valid || !normalizedAmount}
            >
              {pending ? t.saving : t.createTransaction}
            </Button>
          </div>
        )
      }
    >
      {command ? (
        <div className="space-y-3">
          <ErrorState text={pendingMessage ?? t.pendingSettlement} />
          <p className="text-sm text-neutral-300">
            {command.amount} · {command.settlementDate}
          </p>
        </div>
      ) : (
        <form
          id={formId}
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!valid || !normalizedAmount) return;
            void submit({
              id: debt.id,
              accountId: selectedAccountId,
              amount: normalizedAmount,
              settlementDate,
            });
          }}
        >
          <FormField label={t.operationType}>
            <Select uiLocale={locale} value="DEBT_SETTLEMENT" disabled>
              <option value="DEBT_SETTLEMENT">{t.debtRepayment}</option>
            </Select>
          </FormField>
          <FormField label={t.selectedDebt}>
            <Select
              uiLocale={locale}
              value={debt.id}
              disabled={pending}
              onChange={(event) => setDebtId(event.target.value)}
            >
              {openDebts.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.name} · {candidate.amount} {candidate.currency}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label={t.account}>
            <Select
              uiLocale={locale}
              value={selectedAccountId}
              disabled={pending || !accountOptions.length}
              onChange={(event) => setAccountId(event.target.value)}
            >
              {accountOptions.map((account) => (
                <option
                  key={account.id}
                  value={account.id}
                  data-icon-emoji={financeAccountSelectEmoji(account)}
                  data-option-meta={account.currency}
                >
                  {account.name} · {account.currency}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label={t.amount} error={amountError}>
            <Input
              autoFocus
              inputMode="decimal"
              aria-invalid={!!amountError}
              aria-label={t.amount}
              suffix={selectedAccount?.currency}
              value={amount}
              disabled={pending}
              onChange={(event) => setAmount(event.target.value)}
            />
          </FormField>
          <FormField label={t.settlementDate}>
            <DateInput
              value={settlementDate}
              disabled={pending}
              onChange={(event) => setSettlementDate(event.target.value)}
            />
          </FormField>
          {accounts.isError ? (
            <div className="sm:col-span-2">
              <ErrorState text={t.accountLoadError} />
              <Button type="button" onClick={() => void accounts.refetch()}>
                {t.retry}
              </Button>
            </div>
          ) : !accounts.isLoading && !accountOptions.length ? (
            <div className="sm:col-span-2">
              <ErrorState text={t.settlementCurrencyRequired} />
            </div>
          ) : null}
          <p className="text-xs text-neutral-400 sm:col-span-2">
            {t.settleDescription} {t.settlementCurrencyRequired}
          </p>
        </form>
      )}
    </Modal>
  );
}
