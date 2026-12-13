"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { splitConsumerFinanceSharedExpense } from "@telegram-system/shared";
import type {
  ConsumerFinanceAccount,
  ConsumerFinanceInvestment,
  ConsumerFinanceRegularPayment,
  ConsumerFinanceRegularPaymentConfirmation,
  ConsumerFinanceCategory,
  ConsumerFinanceTransaction,
  ConsumerFinanceTransactionInput,
  ConsumerFinanceTransactionPurpose,
  ConsumerFinanceExpenseNecessity,
} from "@telegram-system/shared";
import {
  Button,
  DateInput,
  FinanceNecessityToggle,
  FormField,
  Input,
  Modal,
  Select,
} from "@consumer-finance/web/components/ui";
import { consumerFinanceApi } from "@consumer-finance/web/lib/api/consumer-finance-api";
import { consumerFinanceObligationsApi } from "@consumer-finance/web/lib/api/consumer-finance-obligations-api";
import { consumerFinanceKeys } from "@consumer-finance/web/lib/query/consumer-finance-query-keys";
import {
  financeCalendarDate,
  financeOccurredAtForDate,
  financeToday,
} from "@consumer-finance/web/lib/formatters/consumer-finance-date";
import { type FinanceLocale } from "@consumer-finance/web/components/i18n/core";
import { financeTransactionsCopy } from "@consumer-finance/web/components/i18n/transactions";
import { localizeFinanceCategory } from "@consumer-finance/web/components/catalog/finance-category-i18n";
import { financeAccountSelectEmoji } from "@consumer-finance/web/components/accounts/finance-account-select-icon";
import {
  QuickInvestmentPicker,
  useQuickInvestmentContribution,
} from "@consumer-finance/web/components/ledger/finance-quick-investment";
import { confirmQuickRegularPayment, quickRegularPaymentError, QuickRegularPaymentPicker, useQuickRegularPaymentResult } from "@consumer-finance/web/components/ledger/finance-quick-regular-payment";

import { normalizePositiveFinanceAmount } from "@consumer-finance/web/lib/finance-money-input";

type TransactionMeaning =
  | ConsumerFinanceTransactionPurpose
  | "SHARED_EXPENSE"
  | "REGULAR_PAYMENT";

function normalizeMoneyInput(value: string) {
  // Pasted amounts carry spaces ("1 000,50 "), which the API rejects.
  return value.replace(/\s/g, "").replace(/,/g, ".");
}

function moneyValue(value: string) {
  const parsed = Number(normalizeMoneyInput(value));
  return Number.isFinite(parsed) ? parsed : 0;
}

export function FinanceTransactionEditor({
  botId,
  accounts,
  categories,
  editing,
  locale,
  timezone,
  onClose,
  onSaved,
  initiallyOpenType = null,
  onSpecialAction,
  onSaveDraft,
  allowedCurrency,
}: {
  botId: string;
  accounts: ConsumerFinanceAccount[];
  categories: ConsumerFinanceCategory[];
  editing: ConsumerFinanceTransaction | null;
  locale: FinanceLocale;
  timezone: string;
  onClose: () => void;
  onSaved: (item: ConsumerFinanceTransaction) => void;
  initiallyOpenType?: ConsumerFinanceTransactionInput["type"] | null;
  onSpecialAction?: (action: "transfer" | "debt" | "investment") => void;
  /** Proposal review reuses this form without writing a ledger transaction. */
  onSaveDraft?: (payload: ConsumerFinanceTransactionInput) => Promise<void>;
  allowedCurrency?: string;
}) {
  const client = useQueryClient();
  const t = financeTransactionsCopy(locale);
  const [open, setOpen] = useState(!!initiallyOpenType);
  const [type, setType] = useState<ConsumerFinanceTransactionInput["type"]>(
    editing?.type ?? initiallyOpenType ?? "EXPENSE",
  );
  const [amount, setAmount] = useState(editing?.amount ?? "");
  const [meaning, setMeaning] = useState<TransactionMeaning>(
    editing?.purpose ?? "ORDINARY",
  );
  const linkedInvestment = Boolean(editing?.purpose.startsWith("INVESTMENT_"));
  const purpose =
    meaning === "SHARED_EXPENSE" || meaning === "REGULAR_PAYMENT"
      ? "ORDINARY"
      : meaning;
  const payingRegular = meaning === "REGULAR_PAYMENT";
  const [regularPayment, setRegularPayment] =
    useState<ConsumerFinanceRegularPayment | null>(null);
  const quickPayment = useQuickRegularPaymentResult(botId, locale, onSaved);
  const payingInvestment = !editing && meaning === "INVESTMENT_CONTRIBUTION";
  const [investment, setInvestment] =
    useState<ConsumerFinanceInvestment | null>(null);
  const contributeToInvestment = useQuickInvestmentContribution(botId);
  const [necessity, setNecessity] = useState<ConsumerFinanceExpenseNecessity>(
    editing?.necessity ?? "DISCRETIONARY",
  );
  const [accountId, setAccountId] = useState(editing?.accountId ?? "");
  const [categoryId, setCategoryId] = useState(editing?.categoryId ?? "");
  const [description, setDescription] = useState(editing?.description ?? "");
  const [occurredAt, setOccurredAt] = useState(
    editing
      ? financeCalendarDate(editing.occurredAt, timezone)
      : financeToday(timezone),
  );
  const [participants, setParticipants] = useState([
    { name: "", amount: "", dueDate: financeToday(timezone) },
  ]);
  const activeAccounts = accounts.filter(
    (item) =>
      (!item.archivedAt || item.id === accountId) &&
      (!linkedInvestment || item.currency === editing?.currency) &&
      (!allowedCurrency || item.currency === allowedCurrency) &&
      (!payingInvestment || !investment || item.currency === investment.currency),
  );
  const account =
    activeAccounts.find((item) => item.id === accountId) ?? activeAccounts[0];
  const categoryParents = new Set(
    categories.filter((item) => !item.archivedAt && item.parentId).map((item) => item.parentId),
  );
  const visibleCategories = categories.filter(
    (item) =>
      ((item.type === type && !item.archivedAt && !categoryParents.has(item.id)) ||
        item.id === categoryId),
  );
  const participantTotal = participants.reduce(
    (sum, participant) => sum + moneyValue(participant.amount),
    0,
  );
  // Exact split shared with the API. Float arithmetic here used to send an
  // own share like 333.34000000000003, which the API rejected.
  const split = splitConsumerFinanceSharedExpense(
    amount,
    participants.map((participant) => participant.amount),
  );
  const sharedValid =
    meaning !== "SHARED_EXPENSE" ||
    (!!split &&
      participants.every(
        (participant) =>
          !!participant.name.trim() &&
          /^\d{4}-\d{2}-\d{2}$/.test(participant.dueDate),
      ));
  const normalizedAmount = normalizePositiveFinanceAmount(normalizeMoneyInput(amount));
  const archivedPaymentAccount = payingRegular && !!account?.archivedAt;
  const valid =
    !!account &&
    !archivedPaymentAccount &&
    normalizedAmount !== null &&
    !!occurredAt &&
    sharedValid &&
    (!payingRegular || !!regularPayment) && (!payingInvestment || !!investment);
  const mutation = useMutation<ConsumerFinanceTransaction | ConsumerFinanceRegularPaymentConfirmation>({
    mutationFn: () => {
      if (normalizedAmount === null) throw new Error("Invalid transaction amount");
      const payload: ConsumerFinanceTransactionInput = {
        accountId: accountId || account?.id || "",
        categoryId: categoryId || undefined,
        type,
        amount: normalizedAmount,
        ...(purpose !== "ORDINARY"
          ? {
              purpose: purpose as ConsumerFinanceTransactionInput["purpose"],
            }
          : {}),
        ...(type === "EXPENSE" &&
        purpose === "ORDINARY" &&
        necessity !== "UNSPECIFIED"
          ? { necessity }
          : {}),
        description: description.trim() || undefined,
        occurredAt: financeOccurredAtForDate(
          occurredAt,
          timezone,
          editing?.occurredAt,
        ),
      };
      if (payingInvestment && investment) {
        return contributeToInvestment(investment, {
          accountId: account?.id ?? "",
          amount: normalizedAmount,
          occurredAt: payload.occurredAt,
          note: payload.description,
        });
      }
      if (!editing && payingRegular && regularPayment)
        return confirmQuickRegularPayment(botId, regularPayment, payload);
      if (!editing && meaning === "SHARED_EXPENSE") {
        return consumerFinanceObligationsApi
          .createSharedExpense(botId, {
            accountId: payload.accountId,
            categoryId: payload.categoryId,
            amount: normalizedAmount,
            ownShare: split?.ownShare,
            description: payload.description,
            occurredAt: payload.occurredAt,
            necessity: payload.necessity,
            participants,
          })
          .then((result) => result.transaction);
      }
      if (onSaveDraft && editing)
        return onSaveDraft({
          ...payload,
          economicAmount: undefined,
        }).then(() => editing);
      return editing
        ? consumerFinanceApi.updateTransaction(botId, editing.id, payload)
        : consumerFinanceApi.createTransaction(botId, payload);
    },
    onError: (error) => {
      if (payingRegular && quickPayment.refreshAfterConflict(error))
        setRegularPayment(null);
    },
    onSuccess: (item) => {
      if ("transaction" in item) {
        quickPayment.complete(item);
        setRegularPayment(null);
      } else {
        onSaved(item);
      }
      if (payingInvestment) setInvestment(null);
      if (!editing && meaning === "SHARED_EXPENSE") {
        void client.invalidateQueries({
          queryKey: consumerFinanceKeys.debtsRoot(botId),
        });
      }
      setOpen(false);
      if (!editing) {
        setAmount("");
        setMeaning("ORDINARY");
        setNecessity("UNSPECIFIED");
        setDescription("");
        setCategoryId("");
        setOccurredAt(financeToday(timezone));
      }
    },
  });
  if (quickPayment.prompt) return quickPayment.prompt;
  const saveError = quickRegularPaymentError(
    mutation.error, payingRegular, archivedPaymentAccount,
  );
  return (
    <Modal
      open={open || !!editing}
      closeLabel={t.close}
      onClose={() => {
        if (payingRegular && mutation.isPending) return;
        setOpen(false);
        onClose();
      }}
      title={editing ? t.editTransaction : t.addTransaction}
    >
      <div className="grid grid-cols-2 gap-3">
        <FormField label={t.transactionType}>
          <Select
            uiLocale={locale}
            value={type}
            disabled={linkedInvestment || Boolean(onSaveDraft)}
            onChange={(event) => {
              if (event.target.value === "TRANSFER") {
                onClose();
                onSpecialAction?.("transfer");
                return;
              }
              setType(event.target.value as typeof type);
              setCategoryId("");
              setMeaning("ORDINARY");
            }}
          >
            <option className="text-white" value="EXPENSE" data-icon-symbol="expense">{t.expense}</option>
            <option className="text-white" value="INCOME" data-icon-symbol="income">{t.income}</option>
            {!editing ? <option className="text-white" value="TRANSFER" data-icon-symbol="transfer">{t.transfers}</option> : null}
          </Select>
        </FormField>
        {purpose === "ORDINARY" && !payingRegular ? (
          <FormField label={t.category}>
            <Select
              uiLocale={locale}
              value={categoryId}
              onChange={(event) => {
                setCategoryId(event.target.value);
                const category = categories.find(
                  (item) => item.id === event.target.value,
                );
                if (category?.necessity && category.necessity !== "UNSPECIFIED")
                  setNecessity(category.necessity);
              }}
            >
              <option value="">{t.uncategorized}</option>
              {visibleCategories.map((item) => (
                <option
                  key={item.id}
                  value={item.id}
                  data-icon-emoji={
                    item.iconPresentation.type === "unicode"
                      ? item.iconPresentation.value
                      : undefined
                  }
                >
                  {localizeFinanceCategory(item.name, item.key, locale)}
                </option>
              ))}
            </Select>
          </FormField>
        ) : (
          <div />
        )}
        <FormField label={t.account}>
          <Select
            uiLocale={locale}
            value={accountId || account?.id || ""}
            onChange={(event) => setAccountId(event.target.value)}
          >
            {activeAccounts.map((item) => (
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
        <FormField label={t.amount}>
          <Input
            inputMode="decimal"
            suffix={account?.currency}
            value={amount}
            onChange={(event) => setAmount(normalizeMoneyInput(event.target.value))}
          />
        </FormField>
        {!linkedInvestment ? <FormField className="col-span-2" label={t.transactionMeaning}>
          <Select
            uiLocale={locale}
            value={meaning}
            onChange={(event) => {
              setMeaning(event.target.value as TransactionMeaning);
              if (event.target.value !== "ORDINARY") {
                setCategoryId("");
              }
            }}
          >
            <option value="ORDINARY" data-icon-emoji={type === "INCOME" ? "💰" : "💸"}>
              {type === "INCOME" ? t.ordinaryIncome : t.ordinaryExpense}
            </option>
            {type === "INCOME" ? (
              <option value="REIMBURSEMENT" data-icon-emoji="↩️">{t.reimbursement}</option>
            ) : null}
            {type === "INCOME" ? (
              <option value="PASS_THROUGH" data-icon-emoji="🤝">{t.passThrough}</option>
            ) : null}
            {type === "EXPENSE" && !editing ? (
              <option value="SHARED_EXPENSE" data-icon-emoji="👥">{t.sharedExpense}</option>
            ) : null}
            {type === "EXPENSE" && !editing && !onSaveDraft ? (
              <option value="INVESTMENT_CONTRIBUTION" data-icon-emoji="📈">{t.payInvestment}</option>
            ) : null}
            {type === "EXPENSE" && !editing && !onSaveDraft ? (
              <option value="REGULAR_PAYMENT" data-icon-emoji="🔁">{t.payRegularPayment}</option>
            ) : null}
          </Select>
        </FormField> : null}
        {payingRegular ? (
          <QuickRegularPaymentPicker
            botId={botId}
            locale={locale}
            value={regularPayment}
            onChange={(payment) => {
              mutation.reset();
              setRegularPayment(payment);
              if (!payment) return;
              setAmount(payment.amount);
              setAccountId(payment.accountId);
              setDescription(payment.name);
            }}
          />
        ) : null}
        {payingInvestment ? (
          <QuickInvestmentPicker
            botId={botId}
            locale={locale}
            value={investment}
            onChange={(next) => {
              setInvestment(next);
              setAccountId("");
            }}
          />
        ) : null}
        {meaning === "SHARED_EXPENSE" ? (
          <div className="col-span-2 space-y-3 rounded-xl border border-sky-900/70 bg-sky-950/20 p-3">
            <p className="text-xs text-sky-200">{t.sharedExpenseHelp}</p>
            {participants.map((participant, index) => (
              <div
                className="grid grid-cols-2 gap-2"
                key={index}
              >
                <Input
                  aria-label={t.participantName}
                  placeholder={t.participantName}
                  value={participant.name}
                  onChange={(event) =>
                    setParticipants((current) =>
                      current.map((item, itemIndex) =>
                        itemIndex === index
                          ? { ...item, name: event.target.value }
                          : item,
                      ),
                    )
                  }
                />
                <Input
                  aria-label={t.participantDebt}
                  inputMode="decimal"
                  suffix={account?.currency}
                  placeholder={t.participantDebt}
                  value={participant.amount}
                  onChange={(event) =>
                    setParticipants((current) =>
                      current.map((item, itemIndex) =>
                        itemIndex === index
                          ? {
                              ...item,
                              amount: normalizeMoneyInput(event.target.value),
                            }
                          : item,
                      ),
                    )
                  }
                />
                <DateInput
                  className="col-span-2"
                  aria-label={t.returnBy}
                  lang={locale}
                  value={participant.dueDate}
                  onChange={(event) =>
                    setParticipants((current) =>
                      current.map((item, itemIndex) =>
                        itemIndex === index
                          ? { ...item, dueDate: event.target.value }
                          : item,
                      ),
                    )
                  }
                />
                {participants.length > 1 && index > 0 ? (
                  <Button
                    className="col-span-2 w-full"
                    variant="danger"
                    onClick={() =>
                      setParticipants((current) =>
                        current.filter((_, itemIndex) => itemIndex !== index),
                      )
                    }
                  >
                    {t.removeParticipant}
                  </Button>
                ) : null}
              </div>
            ))}
            <Button
              className="w-full"
              onClick={() =>
                setParticipants((current) => [
                  ...current,
                  { name: "", amount: "", dueDate: occurredAt },
                ])
              }
            >
              {t.addParticipant}
            </Button>
            <p className="text-xs text-neutral-400">
              {t.allocated}:{" "}
              {participantTotal.toFixed(2)} / {moneyValue(amount).toFixed(2)} {account?.currency}
            </p>
          </div>
        ) : null}
        {type === "EXPENSE" && purpose === "ORDINARY" && !payingRegular ? (
          <FinanceNecessityToggle
            className="col-span-2"
            value={necessity}
            locale={locale}
            onChange={setNecessity}
          />
        ) : null}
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
        <Button
          className="w-full col-span-2"
          disabled={!valid || mutation.isPending}
          onClick={() => mutation.mutate()}
        >
          {mutation.isPending ? t.saving : t.saveTransaction}
        </Button>
        {saveError ? (
          <p role="alert" className="text-sm text-rose-300 col-span-2">{t[saveError]}</p>
        ) : null}
      </div>
    </Modal>
  );
}
