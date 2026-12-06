"use client";

import { useEffect, useState } from "react";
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
}: {
  debt: ConsumerFinanceDebt;
  botId: string;
  locale: FinanceLocale;
  onClose: () => void;
  onCreate: (intent: DebtSettlementIntent | null) => Promise<unknown>;
  openDebts: ConsumerFinanceDebt[];
  command: DebtSettlementCommand | null;
  pending: boolean;
}) {
  const t = financeDebtsCopy(locale);
  const [failed, setFailed] = useState(false);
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
  const [settlementDate, setSettlementDate] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  useEffect(() => {
    if (command) return;
    setAccountId(debt.accountId);
    setAmount(debt.amount);
  }, [command, debt.accountId, debt.amount, debt.id]);
  const submit = async () => {
    setFailed(false);
    try {
      await onCreate(
        command
          ? null
          : {
              id: debt.id,
              accountId: selectedAccountId,
              amount,
              settlementDate,
            },
      );
      onClose();
    } catch {
      setFailed(true);
    }
  };

  return (
    <Modal
      open
      onClose={() => {
        if (!pending) onClose();
      }}
      closeLabel={t.close}
      title={t.createSettlement}
    >
      {command ? (
        <div className="space-y-3">
          <ErrorState text={t.pendingSettlement} />
          <p className="text-sm text-neutral-300">
            {command.amount} · {command.settlementDate}
          </p>
          <Button
            className="w-full"
            disabled={pending}
            onClick={() => void submit()}
          >
            {pending ? t.saving : t.retrySettlement}
          </Button>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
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
          <FormField label={t.amount}>
            <Input
              autoFocus
              inputMode="decimal"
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
              <Button onClick={() => void accounts.refetch()}>{t.retry}</Button>
            </div>
          ) : !accounts.isLoading && !accountOptions.length ? (
            <div className="sm:col-span-2">
              <ErrorState text={t.settlementCurrencyRequired} />
            </div>
          ) : null}
          <p className="text-xs text-neutral-400 sm:col-span-2">
            {t.settleDescription} {t.settlementCurrencyRequired}
          </p>
          <div className="flex justify-end gap-2 sm:col-span-2">
            <Button variant="cancel" disabled={pending} onClick={onClose}>
              {t.cancel}
            </Button>
            <Button
              disabled={
                pending ||
                accounts.isLoading ||
                accounts.isError ||
                !selectedAccountId ||
                !settlementDate ||
                !(Number(amount) > 0)
              }
              onClick={() => void submit()}
            >
              {pending ? t.saving : t.createTransaction}
            </Button>
          </div>
          {failed ? (
            <div className="sm:col-span-2">
              <ErrorState text={t.debtSettleError} />
            </div>
          ) : null}
        </div>
      )}
    </Modal>
  );
}
