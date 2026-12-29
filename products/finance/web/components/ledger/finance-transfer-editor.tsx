"use client";

import { normalizePositiveFinanceAmount } from "@consumer-finance/web/lib/finance-money-input";
import { useId, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { ArrowUpDown, Plus, RotateCcw } from "lucide-react";
import type {
  ConsumerFinanceAccount,
  ConsumerFinanceTransfer,
  ConsumerFinanceTransferInput,
} from "@telegram-system/shared";
import {
  Button,
  DateInput,
  FormField,
  Input,
  Modal,
  Select,
} from "@consumer-finance/web/components/ui";
import { consumerFinanceApi } from "@consumer-finance/web/lib/api/consumer-finance-api";
import { isFinanceImportInProgress } from "@consumer-finance/web/lib/api/finance-import-error";
import { financeTransactionsCopy } from "@consumer-finance/web/components/i18n/transactions";
import {
  financeCalendarDate,
  financeOccurredAtForDate,
  financeToday,
} from "@consumer-finance/web/lib/formatters/consumer-finance-date";
import { useFinanceFeedback } from "@consumer-finance/web/components/ui/finance-feedback";
import { type FinanceLocale } from "@consumer-finance/web/components/i18n/core";
import { financeTransfersCopy } from "@consumer-finance/web/components/i18n/transfers";
import { financeAccountSelectEmoji } from "@consumer-finance/web/components/accounts/finance-account-select-icon";

export function FinanceTransferEditor({
  botId,
  accounts,
  locale,
  timezone,
  editing,
  initiallyOpen,
  onClose,
  onSaved,
  onCreateTransaction,
}: {
  botId: string;
  accounts: ConsumerFinanceAccount[];
  locale: FinanceLocale;
  timezone: string;
  editing: ConsumerFinanceTransfer | null;
  initiallyOpen: boolean;
  onClose: () => void;
  onSaved: (item: ConsumerFinanceTransfer) => void;
  onCreateTransaction?: () => void;
}) {
  const t = financeTransfersCopy(locale);
  const { pushToast } = useFinanceFeedback();
  const formId = useId();
  const [open, setOpen] = useState(initiallyOpen);
  const [fromAccountId, setFrom] = useState(editing?.fromAccountId ?? "");
  const [toAccountId, setTo] = useState(editing?.toAccountId ?? "");
  const [amount, setAmount] = useState(editing?.fromAmount ?? "");
  const normalizedAmount = normalizePositiveFinanceAmount(amount);
  const amountError =
    amount && !normalizedAmount ? t.invalidPositiveAmount : undefined;
  const [toAmount, setToAmount] = useState(editing?.toAmount ?? "");
  const normalizedToAmount = normalizePositiveFinanceAmount(toAmount);
  const toAmountError =
    toAmount && !normalizedToAmount ? t.invalidPositiveAmount : undefined;
  const [description, setDescription] = useState(editing?.description ?? "");
  const [occurredAt, setOccurredAt] = useState(
    editing
      ? financeCalendarDate(editing.occurredAt, timezone)
      : financeToday(timezone),
  );
  const fromOptions = accounts.filter(
    (item) =>
      (!item.archivedAt || item.id === fromAccountId) &&
      item.id !== toAccountId,
  );
  const toOptions = accounts.filter(
    (item) =>
      (!item.archivedAt || item.id === toAccountId) &&
      item.id !== fromAccountId,
  );
  const from =
    accounts.find((item) => item.id === fromAccountId) ?? fromOptions[0];
  const to = accounts.find((item) => item.id === toAccountId);
  const same = !!from && !!to && from.id === to.id;
  // Different currencies: an empty received amount means "use the server rate";
  // a typed value is the owner's actual amount and is never overwritten.
  const crossCurrency = !!from && !!to && from.currency !== to.currency;
  const valid =
    !!from &&
    !!to &&
    !same &&
    (normalizedToAmount !== null || (crossCurrency && !toAmount)) &&
    !!occurredAt;
  const swapAccounts = () => {
    if (!from || !to) return;
    const nextFrom = to;
    const nextTo = from;
    setFrom(nextFrom.id);
    setTo(nextTo.id);
    // The sent amount stays; a manual received amount belonged to the old direction.
    setToAmount(nextFrom.currency === nextTo.currency ? amount : "");
  };
  const mutation = useMutation({
    mutationFn: (sentAmount: string) => {
      const payload: ConsumerFinanceTransferInput = {
        fromAccountId: fromAccountId || from?.id || "",
        toAccountId,
        amount: sentAmount,
        ...(normalizedToAmount ? { toAmount: normalizedToAmount } : {}),
        description: description.trim() || undefined,
        occurredAt: financeOccurredAtForDate(
          occurredAt,
          timezone,
          editing?.occurredAt,
        ),
      };
      return editing
        ? consumerFinanceApi.updateTransfer(botId, editing.id, payload)
        : consumerFinanceApi.createTransfer(botId, payload);
    },
    onSuccess: (item) => {
      onSaved(item);
      setOpen(false);
      pushToast(t.savedToast, "success");
    },
    onError: (error) => pushToast(isFinanceImportInProgress(error)
      ? financeTransactionsCopy(locale).regularPaymentImportInProgress
      : t.transferSaveError, "error"),
  });
  const activeCount = accounts.filter((item) => !item.archivedAt).length;
  return (
    <>
      <Button
        variant="secondary"
        className="w-full"
        disabled={activeCount < 2}
        onClick={() => {
          setFrom(accounts.find((item) => !item.archivedAt)?.id ?? "");
          setTo("");
          setAmount("");
          setToAmount("");
          setDescription("");
          setOccurredAt(financeToday(timezone));
          setOpen(true);
        }}
      >
        <Plus size={16} /> {t.addTransfer}
      </Button>
      {activeCount < 2 ? (
        <p className="text-sm text-neutral-400">{t.notEnoughAccounts}</p>
      ) : null}
      <Modal
        open={open || !!editing}
        closeLabel={t.close}
        onClose={() => {
          setOpen(false);
          onClose();
        }}
        title={editing ? t.editTransfer : t.addTransfer}
        loading={mutation.isPending}
        footer={
          <Button
            className="w-full"
            type="submit"
            form={formId}
            loading={mutation.isPending}
            disabled={!valid || !normalizedAmount || mutation.isPending}
          >
            {mutation.isPending ? t.saving : t.saveTransfer}
          </Button>
        }
      >
        <form
          id={formId}
          className="grid grid-cols-2 gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!valid || !normalizedAmount || mutation.isPending) return;
            mutation.mutate(normalizedAmount);
          }}
        >
          <FormField label={t.fromAccount}>
            <Select
              uiLocale={locale}
              value={fromAccountId || from?.id || ""}
              onChange={(event) => {
                setFrom(event.target.value);
                const source = accounts.find(
                  (item) => item.id === event.target.value,
                );
                if (to)
                  setToAmount(source?.currency === to.currency ? amount : "");
              }}
            >
              {fromOptions.map((item) => (
                <option
                  key={item.id}
                  value={item.id}
                  data-icon-emoji={financeAccountSelectEmoji(item)}
                  data-option-meta={item.currency}
                >
                  {item.name}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField label={t.toAccount}>
            <Select
              uiLocale={locale}
              value={toAccountId}
              onChange={(event) => {
                setTo(event.target.value);
                const destination = accounts.find(
                  (item) => item.id === event.target.value,
                );
                setToAmount(
                  destination?.currency === from?.currency ? amount : "",
                );
              }}
            >
              <option value="">{t.selectAccount}</option>
              {toOptions.map((item) => (
                <option
                  key={item.id}
                  value={item.id}
                  data-icon-emoji={financeAccountSelectEmoji(item)}
                  data-option-meta={item.currency}
                >
                  {item.name}
                </option>
              ))}
            </Select>
          </FormField>
          <div className="col-span-2 flex justify-center">
            <Button
              type="button"
              variant="secondary"
              aria-label={t.swapAccounts}
              title={t.swapAccounts}
              disabled={!from || !to}
              onClick={swapAccounts}
            >
              <ArrowUpDown size={16} />
            </Button>
          </div>
          <FormField label={t.sentAmount} error={amountError} required>
            <Input
              inputMode="decimal"
              aria-invalid={!!amountError}
              suffix={from?.currency}
              value={amount}
              onChange={(event) => {
                setAmount(event.target.value);
                if (from && to && from.currency === to.currency)
                  setToAmount(event.target.value);
                // A stored, server-calculated received amount is not a typed one:
                // changing the sent amount returns to the automatic rate.
                else if (editing && toAmount === editing.toAmount)
                  setToAmount("");
              }}
            />
          </FormField>
          <FormField label={t.receivedAmount} error={toAmountError} required={!crossCurrency}>
            <Input
              inputMode="decimal"
              aria-invalid={!!toAmountError}
              suffix={to?.currency}
              disabled={!to}
              placeholder={crossCurrency ? t.automaticAmount : undefined}
              value={toAmount}
              onChange={(event) => setToAmount(event.target.value)}
            />
            {crossCurrency && toAmount ? (
              <button
                type="button"
                className="mt-1 inline-flex items-center gap-1 text-xs text-sky-300"
                onClick={() => setToAmount("")}
              >
                <RotateCcw size={12} aria-hidden="true" />{" "}
                {t.resetReceivedAmount}
              </button>
            ) : null}
          </FormField>
          <FormField label={t.date}>
            <DateInput
              lang={locale}
              value={occurredAt}
              onChange={(event) => setOccurredAt(event.target.value)}
            />
          </FormField>
          <FormField label={t.description}>
            <Input
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </FormField>
          {same ? (
            <p className="text-sm text-rose-300 col-span-2">
              {t.sameAccountError}
            </p>
          ) : null}
          {onCreateTransaction ? (
            <Button
              type="button"
              variant="secondary"
              className="col-span-2"
              onClick={() => {
                setOpen(false);
                onCreateTransaction();
              }}
            >
              {t.switchToTransaction}
            </Button>
          ) : null}
        </form>
      </Modal>
    </>
  );
}
