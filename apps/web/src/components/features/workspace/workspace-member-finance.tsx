"use client";

import { currencyLabel } from "@/lib/features/finance/currency-label";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Banknote, Landmark, TrendingUp } from "lucide-react";
import { IconAvatar } from "@/components/icons/icon-avatar";
import type { DisplayMoney } from "@telegram-system/shared";
import { FinanceTransactionRow } from "@/components/features/finance/internal/finance-overview-list-rows";
import { DisplayMoneyAmount } from "@/components/ui/display-money-amount";
import { accountsApi, memberFinanceApi, workspaceMembersApi } from "@/lib/api";
import type { MemberFinanceSummary } from "@/lib/api-types";
import { formatDate } from "@/lib/date-format";
import { amountInDisplayCurrency } from "@/lib/features/finance/money";
import { useFinanceDisplay } from "@/providers/finance-display-provider";
import {
  ErrorState,
  Button,
  CustomSelect,
  EmptyState,
  FormField,
  Modal,
  Skeleton,
} from "@/components/ui/primitives";
import { CurrencyAmountInput } from "@/components/ui/currency-amount-input";
import {
  accountKeys,
  dashboardKeys,
  memberFinanceKeys,
  workspaceKeys,
} from "@/lib/query-keys";
import { useWorkspaceText } from "./use-workspace-text";

type SalaryAction = "pay" | "invest";
type InvestmentLedgerTab = "investments" | "reinvestments";

export function WorkspaceMemberFinance({
  member,
  summary,
  canManage,
}: {
  member: { id: string; user: { name: string } };
  summary?: MemberFinanceSummary;
  canManage: boolean;
}) {
  const queryClient = useQueryClient();
  const { text } = useWorkspaceText();
  const [open, setOpen] = useState(false);
  const [ledgerTab, setLedgerTab] =
    useState<InvestmentLedgerTab>("investments");
  const [salaryAction, setSalaryAction] = useState<SalaryAction | null>(null);
  const [amount, setAmount] = useState<{ text: string; currency: string } | null>(null);
  const display = useFinanceDisplay();
  const currency = summary?.primaryCurrency;
  const investmentCurrency = display.currency ?? currency;
  const inputCurrency = display.currency ?? currency ?? "USD";
  const amountText = amount?.currency === inputCurrency ? amount.text : "";
  const converted = amountInDisplayCurrency(amountText || null, inputCurrency, currency ?? inputCurrency, display.rates);
  const enteredAmount = converted === null ? 0 : Math.round(converted * 100) / 100;
  const [accountId, setAccountId] = useState("");
  const investments = useQuery({
    queryKey: memberFinanceKeys.investmentTransactions(member.id, investmentCurrency),
    queryFn: () => workspaceMembersApi.investments(member.id, investmentCurrency),
    enabled: open,
  });
  const reinvestments = useQuery({
    queryKey: memberFinanceKeys.detail(member.id, investmentCurrency),
    queryFn: () => memberFinanceApi.details(member.id, investmentCurrency),
    enabled: open && ledgerTab === "reinvestments",
  });
  const accounts = useQuery({
    queryKey: accountKeys.accounts(),
    queryFn: accountsApi.list,
    enabled: salaryAction === "pay" && canManage,
  });
  const mutation = useMutation({
    mutationFn: () => {
      const value = enteredAmount;
      return salaryAction === "pay"
        ? memberFinanceApi.pay(member.id, { amount: value, accountId })
        : memberFinanceApi.investSalary(member.id, { amount: value });
    },
    onSuccess: async () => {
      setAmount(null);
      setAccountId("");
      setSalaryAction(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: memberFinanceKeys.summaries() }),
        queryClient.invalidateQueries({ queryKey: memberFinanceKeys.detail(member.id) }),
        queryClient.invalidateQueries({
          queryKey: memberFinanceKeys.investmentTransactions(member.id),
        }),
        queryClient.invalidateQueries({ queryKey: workspaceKeys.members() }),
        queryClient.invalidateQueries({ queryKey: accountKeys.accounts() }),
        queryClient.invalidateQueries({ queryKey: dashboardKeys.summary() }),
        queryClient.invalidateQueries({ queryKey: accountKeys.investments() }),
      ]);
    },
  });

  if (!summary || !currency) return null;

  const total = summary.investments.total;
  const principal = Math.max(0, summary.investments.principal);
  const reinvested = summary.investments.investorEarnings;
  const maximum = summary.commissionPayable;
  const hasPayableCommission = maximum > 0;
  const hasFinanceData = total > 0 || hasPayableCommission;

  if (!hasFinanceData) return null;

  const earned = summary.displayMoney?.commissionEarned ?? { amount: String(summary.commissionEarned), currency };
  const payable = summary.displayMoney?.commissionPayable ?? { amount: String(maximum), currency };
  const invested = summary.displayMoney?.principal ?? { amount: String(principal), currency };
  const profit = summary.displayMoney?.investorEarnings ?? { amount: String(reinvested), currency };

  const closeSalaryAction = () => {
    setSalaryAction(null);
    setAmount(null);
    setAccountId("");
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-3 w-full rounded-xl border border-neutral-800 bg-neutral-950/60 p-3 text-left transition hover:border-emerald-500/30"
      >
        {hasPayableCommission ? (
          <div className="flex items-center justify-between gap-3 text-xs">
            <span className="flex items-center gap-1.5 text-neutral-400">
              <Banknote size={14} className="text-emerald-300" /> {text("common.memberMoney.commissionPayable")}
            </span>
            <strong className="tabular-nums text-emerald-300">
              <DisplayMoneyAmount compact={false} money={payable} />
            </strong>
          </div>
        ) : null}
        {total > 0 ? (
          <div
            className={`${hasPayableCommission ? "mt-3" : ""} grid grid-cols-2 gap-2 text-[11px] text-neutral-500`}
          >
            <span>{text("common.memberMoney.invested")} <DisplayMoneyAmount compact={false} money={invested} /></span>
            <span className="text-right">
              {text("common.memberMoney.reinvested")} <DisplayMoneyAmount compact={false} money={profit} />
            </span>
          </div>
        ) : null}
      </button>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={text("common.memberMoney.title", { name: member.user.name })}
        titleIcon={<Landmark size={18} />}
      >
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Metric label={text("common.memberMoney.earned")} money={earned} />
          {hasPayableCommission ? (
            <Metric label={text("common.memberMoney.toPay")} money={payable} />
          ) : null}
          <Metric label={text("common.memberMoney.invested")} money={invested} />
          <Metric label={text("common.memberMoney.reinvested")} money={profit} />
        </div>

        {canManage && hasPayableCommission ? (
          <div className="mt-5 flex flex-wrap gap-2">
            <Button
              type="button"
              onClick={() => {
                setOpen(false);
                setSalaryAction("pay");
              }}
            >
              <Banknote size={15} /> {text("common.memberMoney.pay")}
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setOpen(false);
                setSalaryAction("invest");
              }}
            >
              <TrendingUp size={15} /> {text("common.memberMoney.invest")}
            </Button>
          </div>
        ) : null}

        <section className="mt-5" aria-labelledby={`member-investments-${member.id}`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h4
              id={`member-investments-${member.id}`}
              className="font-medium text-white"
            >
              {ledgerTab === "investments"
                ? text("common.memberMoney.investmentTitle")
                : text("common.memberMoney.reinvestmentTitle")}
            </h4>
            <div
              role="tablist"
              aria-label={text("common.memberMoney.history")}
              className="inline-flex rounded-lg border border-neutral-800 bg-neutral-950 p-1 text-xs"
            >
              <LedgerTab
                active={ledgerTab === "investments"}
                onClick={() => setLedgerTab("investments")}
              >
                {text("common.memberMoney.investments")}
              </LedgerTab>
              <LedgerTab
                active={ledgerTab === "reinvestments"}
                onClick={() => setLedgerTab("reinvestments")}
              >
                {text("common.memberMoney.reinvestments")}
              </LedgerTab>
            </div>
          </div>
          <div className="mt-2 overflow-hidden rounded-xl border border-neutral-800">
            {ledgerTab === "investments" && investments.isLoading ? (
              <div
                className="space-y-2 p-3"
                aria-label={text("common.memberMoney.loadingInvestments")}
              >
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            ) : null}
            {ledgerTab === "investments" && investments.isError ? (
              <ErrorState text={text("common.memberMoney.investmentsFailed")} onRetry={() => void investments.refetch()} />
            ) : null}
            {ledgerTab === "investments" && investments.data?.map((transaction) => (
              <FinanceTransactionRow
                key={transaction.id}
                transaction={transaction}
                readOnly
              />
            ))}
            {ledgerTab === "investments" && !investments.isLoading && !investments.data?.length ? (
              <EmptyState text={text("common.memberMoney.noInvestments")} />
            ) : null}
            {ledgerTab === "reinvestments" && reinvestments.isLoading ? (
              <div
                className="space-y-2 p-3"
                aria-label={text("common.memberMoney.loadingReinvestments")}
              >
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            ) : null}
            {ledgerTab === "reinvestments" && reinvestments.isError ? (
              <ErrorState text={text("common.memberMoney.reinvestmentsFailed")} onRetry={() => void reinvestments.refetch()} />
            ) : null}
            {ledgerTab === "reinvestments"
              ? reinvestmentEntries(reinvestments.data?.timeline).map((entry) => (
                  <ReinvestmentRow
                    key={entry.id}
                    entry={entry}
                    currency={currency}
                  />
                ))
              : null}
            {ledgerTab === "reinvestments" && !reinvestments.isLoading && !reinvestmentEntries(reinvestments.data?.timeline).length ? (
              <EmptyState text={text("common.memberMoney.noReinvestments")} />
            ) : null}
          </div>
        </section>
      </Modal>

      <Modal
        open={salaryAction !== null}
        onClose={closeSalaryAction}
        loading={mutation.isPending}
        footer={
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={closeSalaryAction}>
            {text("common.memberMoney.cancel")}
          </Button>
          <Button
            type="button"
            loading={mutation.isPending}
            disabled={
              enteredAmount <= 0 ||
              enteredAmount > maximum ||
              (salaryAction === "pay" && !accountId)
            }
            onClick={() => mutation.mutate()}
          >
            {salaryAction === "pay" ? (
              <Banknote size={15} />
            ) : (
              <TrendingUp size={15} />
            )}
            {text("common.memberMoney.confirm")}
          </Button>
        </div>
        }
        title={text(salaryAction === "pay" ? "common.memberMoney.pay" : "common.memberMoney.invest")}
        titleIcon={
          salaryAction === "pay" ? (
            <Banknote size={18} />
          ) : (
            <TrendingUp size={18} />
          )
        }
      >
        <p className="text-sm text-neutral-400">
          {text("common.memberMoney.available")} <DisplayMoneyAmount compact={false} money={payable} />
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <FormField label={text("common.memberMoney.amount", { currency: currencyLabel(inputCurrency) })}>
            <CurrencyAmountInput
              type="number"
              aria-label={text("common.memberMoney.amount", { currency: currencyLabel(inputCurrency) })}
              currency={inputCurrency}
              min="0.01"
              step="0.01"
              value={amountText}
              onChange={(event) => setAmount({ text: event.target.value, currency: inputCurrency })}
              autoFocus
            />
          </FormField>
          {salaryAction === "pay" ? (
            <FormField label={text("common.memberMoney.account")}>
              <CustomSelect
                value={accountId}
                onChange={setAccountId}
                placeholder={text("common.memberMoney.selectAccount")}
                options={(accounts.data ?? []).map((account) => ({
                  value: account.id,
                  label: account.name,
                  meta: account.currency,
                  iconPresentation: account.iconPresentation ?? undefined,
                  iconFallback: account.currency,
                }))}
              />
            </FormField>
          ) : null}
        </div>
      </Modal>
    </>
  );
}

function LedgerTab({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: string;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`rounded-md px-2.5 py-1.5 font-medium transition ${active ? "bg-blue-600 text-white" : "text-neutral-400 hover:text-white"}`}
    >
      {children}
    </button>
  );
}

type ReinvestmentEntry = {
  id: string;
  type: string;
  date: string;
  amount: number;
  displayAmount?: DisplayMoney;
  title?: string | null;
};

function reinvestmentEntries(timeline?: ReinvestmentEntry[]) {
  return (timeline ?? []).filter(
    (entry) =>
      entry.type === "AUTO_REINVESTMENT" ||
      entry.type.startsWith("REINVESTMENT_"),
  );
}

function ReinvestmentRow({
  entry,
  currency,
}: {
  entry: ReinvestmentEntry;
  currency: string;
}) {
  const { text } = useWorkspaceText();
  const isWithdrawal = entry.amount < 0;
  const isAutomatic = entry.type === "AUTO_REINVESTMENT";
  return (
    <div className="grid gap-3 border-b border-neutral-800 bg-neutral-950 px-4 py-3 last:border-0 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
      <div className="flex min-w-0 items-center gap-3">
        <IconAvatar
          icon={{ type: "unicode", value: isWithdrawal ? "↩️" : "♻️" }}
          label={text("common.memberMoney.reinvestment")}
          size="md"
        />
        <div className="min-w-0">
          <div className="truncate font-medium text-white">
            {entry.title || text(isAutomatic ? "common.memberMoney.profitShare" : "common.memberMoney.profitReinvested")}
          </div>
          <div className="truncate text-xs text-neutral-500">
            {text(isAutomatic ? "common.memberMoney.automatic" : "common.memberMoney.recorded")}
            <span aria-hidden="true"> · </span>
            {formatDate(entry.date)}
          </div>
        </div>
      </div>
      <span className={`font-semibold ${isWithdrawal ? "text-rose-300" : "text-emerald-300"}`}>
        <DisplayMoneyAmount compact={false} money={entry.displayAmount ?? { amount: String(entry.amount), currency }} />
      </span>
    </div>
  );
}

function Metric({
  label,
  money,
}: {
  label: string;
  money: DisplayMoney;
}) {
  return (
    <div className="rounded-xl bg-neutral-950 p-2.5">
      <div className="text-[11px] text-neutral-500">{label}</div>
      <div className="mt-1 text-sm font-semibold tabular-nums text-white">
        <DisplayMoneyAmount compact={false} money={money} />
      </div>
    </div>
  );
}
