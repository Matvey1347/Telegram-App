"use client";

import { useQuery } from "@tanstack/react-query";
import type { ConsumerFinanceAccount, ConsumerFinanceExpenseParticipant } from "@telegram-system/shared";
import { type FinanceLocale } from "@consumer-finance/web/components/i18n/core";
import { financeTransactionsCopy } from "@consumer-finance/web/components/i18n/transactions";
import { financeAccountSelectEmoji } from "@consumer-finance/web/components/accounts/finance-account-select-icon";
import { Button, DateInput, Input, Select } from "@consumer-finance/web/components/ui";
import { consumerFinanceObligationsApi } from "@consumer-finance/web/lib/api/consumer-finance-obligations-api";
import { consumerFinanceKeys } from "@consumer-finance/web/lib/query/consumer-finance-query-keys";
import { normalizeFinanceMoneyInput } from "@consumer-finance/web/lib/finance-money-input";

export function FinanceSharedExpenseParticipants({
  botId, accounts, account, participants, date, locale, allocated, total, onChange,
}: {
  botId: string;
  accounts: ConsumerFinanceAccount[];
  account?: ConsumerFinanceAccount;
  participants: ConsumerFinanceExpenseParticipant[];
  date: string;
  locale: FinanceLocale;
  allocated: string;
  total: string;
  onChange: (participants: ConsumerFinanceExpenseParticipant[]) => void;
}) {
  const t = financeTransactionsCopy(locale);
  const filter = { status: "OPEN", limit: 50 } as const;
  const debts = useQuery({
    queryKey: consumerFinanceKeys.debts(botId, filter),
    queryFn: () => consumerFinanceObligationsApi.debts(botId, filter),
  });
  const eligibleDebts = debts.data?.items?.filter(debt =>
    debt.direction === "OWED_TO_ME" && debt.currency === account?.currency) ?? [];
  const activeAccounts = accounts.filter(item => !item.archivedAt);
  const change = (index: number, patch: Partial<ConsumerFinanceExpenseParticipant>) =>
    onChange(participants.map((row, i) => i === index ? { ...row, ...patch } : row));

  return (
    <div className="col-span-2 space-y-3 rounded-xl border border-sky-900/70 bg-sky-950/20 p-3">
      <p className="text-xs text-sky-200">{t.sharedExpenseHelp}</p>
      {participants.map((participant, index) => {
        const refund = participant.refund;
        const destination = activeAccounts.find(item => item.id === refund?.accountId);
        const selected = refund ? "refund" : participant.debtId ?? "new";
        const shareLabel = refund ? t.participantShare : t.participantDebt;
        return (
          <div className="grid grid-cols-2 gap-2" key={index}>
            <Input aria-label={t.participantName} placeholder={t.participantName}
              value={participant.name} onChange={(event) => change(index, { name: event.target.value })} />
            <Input aria-label={shareLabel} placeholder={shareLabel} inputMode="decimal" suffix={account?.currency}
              value={participant.amount} onChange={(event) => change(index, { amount: normalizeFinanceMoneyInput(event.target.value) })} />
            <Select className="col-span-2" aria-label={t.repaymentMethod} uiLocale={locale} value={selected}
              onChange={(event) => {
                if (event.target.value === "refund") {
                  change(index, { debtId: undefined, refund: { accountId: account?.id ?? "", amount: "" } });
                  return;
                }
                const debt = eligibleDebts.find(item => item.id === event.target.value);
                change(index, { debtId: debt?.id, name: debt?.name ?? participant.name, refund: undefined });
              }}>
              <option value="new">{t.newParticipantDebt}</option>
              <option value="refund">{t.receivedNow}</option>
              {participant.debtId && !eligibleDebts.some(debt => debt.id === participant.debtId) &&
                <option value={participant.debtId}>{participant.name}</option>}
              {eligibleDebts.map(debt => <option key={debt.id} value={debt.id}>{debt.name}</option>)}
            </Select>
            {refund ? <>
              <Select aria-label={t.refundAccount} uiLocale={locale} value={destination?.id ?? ""}
                onChange={(event) => change(index, { refund: { accountId: event.target.value, amount: "" } })}>
                <option value="" disabled>{t.refundAccount}</option>
                {activeAccounts.map(item => (
                  <option key={item.id} value={item.id} data-icon-emoji={financeAccountSelectEmoji(item)}
                    data-option-meta={item.currency}>{item.name}</option>
                ))}
              </Select>
              <Input aria-label={t.receivedAmount} placeholder={t.receivedAmount} inputMode="decimal"
                suffix={destination?.currency} value={refund.amount}
                onChange={(event) => change(index, { refund: { ...refund, amount: normalizeFinanceMoneyInput(event.target.value) } })} />
            </> : null}
            {!participant.debtId ? (
              <DateInput className="col-span-2" aria-label={t.returnBy} lang={locale}
                value={participant.dueDate ?? date} onChange={(event) => change(index, { dueDate: event.target.value })} />
            ) : null}
            {participants.length > 1 && index > 0 ? (
              <Button className="col-span-2 w-full" variant="danger"
                onClick={() => onChange(participants.filter((_, i) => i !== index))}>{t.removeParticipant}</Button>
            ) : null}
          </div>
        );
      })}
      <Button className="w-full" disabled={participants.length >= 20}
        onClick={() => onChange([...participants, { name: "", amount: "", dueDate: date }])}>{t.addParticipant}</Button>
      <p className="text-xs text-neutral-400">{t.allocated}: {allocated} / {total} {account?.currency}</p>
    </div>
  );
}
