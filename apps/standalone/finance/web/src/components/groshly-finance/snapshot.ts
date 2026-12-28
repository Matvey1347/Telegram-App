import { readFinanceRateCache } from "@finance-web/groshly/rate-cache";
import type { ConsumerFinanceDebt, ConsumerFinanceTransaction, ConsumerFinanceTransferPage } from "@telegram-system/shared";
import type { consumerFinanceObligationsApi } from "@consumer-finance/web/lib/api/consumer-finance-obligations-api";
import { financeCalendarDate } from "@consumer-finance/web/lib/formatters/consumer-finance-date";
import type { consumerFinanceInvestmentsApi } from "@consumer-finance/web/lib/api/consumer-finance-investments-api";

export type GroshlySnapshot = Record<string, unknown>;

const defaultEmojiByAccountType = {
  CASH: "💵",
  CARD: "💳",
  SAVINGS: "🐷",
  OTHER: "🏦",
} as const;

function emoji(presentation: unknown, fallback: string) {
  if (
    presentation &&
    typeof presentation === "object" &&
    "type" in presentation &&
    "value" in presentation &&
    (presentation as { type?: unknown }).type === "unicode" &&
    typeof (presentation as { value?: unknown }).value === "string"
  ) {
    return (presentation as { value: string }).value;
  }
  return fallback;
}

function debtSnapshot(debt: ConsumerFinanceDebt, timezone: string) {
  return {
    id: debt.id,
    version: debt.version,
    settled: debt.status === "SETTLED",
    name: debt.name,
    direction: debt.direction === "I_OWE" ? "owe" : "owed",
    amount: Number(debt.amount),
    remaining: Number(debt.amount),
    accountId: debt.accountId,
    originTransactionId: debt.originTransactionId,
    settlementTransactionId: debt.settlementTransactionId,
    hasSettlementHistory: debt.hasSettlementHistory,
    settlements: (debt.settlements ?? []).map((entry) => ({
      id: entry.id,
      amount: Number(entry.amount),
      date: financeCalendarDate(entry.occurredAt, timezone),
      counterDebtName: entry.counterDebt?.name ?? null,
    })),
    recordTransaction: Boolean(debt.originTransactionId),
    currency: debt.currency,
    due: debt.dueAt.slice(0, 10),
    emoji: emoji(debt.iconPresentation, "🤝"),
    notes: debt.note || "",
  };
}

export function groshlySnapshot({
  profile,
  dashboard,
  accounts,
  categories,
  transactions,
  transfers,
  obligations,
}: {
  profile: {
    defaultCurrency: string;
    classifyExpenses: boolean;
    splitExpenses: boolean;
    defaultExpenseCategoryId: string | null;
    defaultIncomeCategoryId: string | null;
    timezone: string;
    locale: "uk" | "ru" | "en";
    localeOverride?: "uk" | "ru" | "en" | null;
    telegramUser: {
      displayName: string;
      username: string | null;
      avatarUrl: string | null;
    };
    displayNameOverride?: string | null;
    avatarUrl?: string | null;
  };
  dashboard?: unknown;
  accounts: Array<{
    id: string;
    name: string;
    iconPresentation: unknown;
    type: keyof typeof defaultEmojiByAccountType;
    currency: string;
    balance: string;
    archivedAt?: string | null;
  }>;
  categories: Array<{
    id: string;
    name: string;
    type: "INCOME" | "EXPENSE";
    parentId?: string | null;
    iconPresentation: unknown;
    archivedAt?: string | null;
    necessity?: "UNSPECIFIED" | "REQUIRED" | "DISCRETIONARY";
  }>;
  transactions: {
    items: Array<{
      id: string;
      debtSettlementDebtId?: string | null;
      originatedDebtId?: string;
      debtGrowths?: { debtId: string; name: string; amount: string }[];
      sharedParticipants?: ConsumerFinanceTransaction["sharedParticipants"];
      refunds?: ConsumerFinanceTransaction["refunds"];
      refundOfId?: string;
      accountId: string;
      categoryId?: string | null;
      splits?: { categoryId: string | null; amount: string }[];
      type: "INCOME" | "EXPENSE";
      purpose:
        | "ORDINARY"
        | "REIMBURSEMENT"
        | "PASS_THROUGH"
        | "DEBT_REPAYMENT"
        | "INVESTMENT_CONTRIBUTION"
        | "INVESTMENT_RETURN";
      amount: string;
      economicAmount?: string;
      recurringPaymentId?: string | null;
      currency: string;
      occurredAt: string;
      description?: string | null;
      necessity?: "UNSPECIFIED" | "REQUIRED" | "DISCRETIONARY";
      category?: { iconPresentation: unknown } | null;
    }>;
    nextCursor?: string | null;
  };
  transfers?: ConsumerFinanceTransferPage;
  obligations?: {
    debts: Awaited<ReturnType<typeof consumerFinanceObligationsApi.debts>>;
    regularPayments: Awaited<
      ReturnType<typeof consumerFinanceObligationsApi.regularPayments>
    >;
    investments: Awaited<ReturnType<typeof consumerFinanceInvestmentsApi.list>>;
  };
}): GroshlySnapshot {
  return {
    version: 20,
    onboarded: true,
    lang: profile.locale === "ru" ? "uk" : profile.locale,
    currency: profile.defaultCurrency,
    classifyExpenses: profile.classifyExpenses,
    splitExpenses: profile.splitExpenses,
    defaultExpenseCategoryId: profile.defaultExpenseCategoryId,
    defaultIncomeCategoryId: profile.defaultIncomeCategoryId,
    theme: "light",
    ...(readFinanceRateCache() ?? {
      rates: { UAH: 1, PLN: 10.7, USD: 41.8, EUR: 48.2 },
      rateSource: "demo",
    }),
    profile: {
      name: profile.displayNameOverride || profile.telegramUser.displayName,
      handle: profile.telegramUser.username
        ? `@${profile.telegramUser.username}`
        : "",
      photo: profile.avatarUrl || profile.telegramUser.avatarUrl || "",
      notifications: true,
    },
    accounts: accounts.map((account) => ({
      id: account.id,
      name: account.name,
      emoji: emoji(
        account.iconPresentation,
        defaultEmojiByAccountType[account.type],
      ),
      balance: Number(account.balance),
      currency: account.currency,
      archivedAt: account.archivedAt ?? null,
    })),
    categories: categories.map((category) => ({
      id: category.id,
      name: category.name,
      nameEn: category.name,
      emoji: emoji(category.iconPresentation, "✨"),
      type: category.type.toLowerCase(),
      parentId: category.parentId ?? undefined,
      archivedAt: category.archivedAt ?? null,
      necessity:
        category.necessity === "REQUIRED"
          ? "essential"
          : category.necessity === "DISCRETIONARY"
            ? "desired"
            : "optional",
    })),
    transactions: [
      ...transactions.items.map((transaction) => ({
        id: transaction.id,
        type: transaction.type.toLowerCase(),
        purpose: transaction.purpose,
        debtSettlementDebtId: transaction.debtSettlementDebtId,
        originatedDebtId: transaction.originatedDebtId,
        growthDebtId: transaction.debtGrowths?.[0]?.debtId,
        sharedParticipants: transaction.sharedParticipants,
        refunds: transaction.refunds,
        refundOfId: transaction.refundOfId,
        shares: transaction.debtGrowths?.map(({ debtId, name, amount }) => ({
          debtId,
          person: name,
          amount,
        })),
        amount: Number(transaction.amount),
        economicAmount: Number(
          transaction.economicAmount ?? transaction.amount,
        ),
        recurringId: transaction.recurringPaymentId || "",
        accountId: transaction.accountId,
        categoryId: transaction.categoryId || "",
        splits: transaction.splits?.map((part) => ({
          categoryId: part.categoryId || "",
          amount: Number(part.amount),
        })),
        title: transaction.description || "",
        emoji: emoji(transaction.category?.iconPresentation, "🧾"),
        date: transaction.occurredAt.slice(0, 10),
        currency: transaction.currency,
        necessity:
          transaction.necessity === "REQUIRED"
            ? "essential"
            : transaction.necessity === "DISCRETIONARY"
              ? "desired"
              : "optional",
      })),
      ...(transfers?.items ?? []).map((transfer) => ({
        id: transfer.id,
        type: "transfer",
        purpose: "ORDINARY",
        amount: Number(transfer.fromAmount),
        receivedAmount: Number(transfer.toAmount),
        accountId: null,
        fromId: transfer.fromAccountId,
        toId: transfer.toAccountId,
        categoryId: null,
        title: transfer.description || "",
        emoji: "🔁",
        date: transfer.occurredAt.slice(0, 10),
        currency: transfer.fromCurrency,
        receivedCurrency: transfer.toCurrency,
      })),
    ].sort((left, right) => right.date.localeCompare(left.date)),
    recurring: (obligations?.regularPayments.items ?? [])
      .filter((payment) => payment.status !== "CANCELED")
      .map((payment) => ({
        id: payment.id,
        version: payment.version,
        nextOccurrenceAt: payment.nextOccurrenceAt,
        title: payment.name,
        amount: Number(payment.amount),
        accountId: payment.accountId,
        categoryId: payment.categoryId || "",
        emoji: emoji(payment.iconPresentation, "🔁"),
        hasSavedEmoji: Boolean(payment.iconPresentation),
        interval: payment.recurrence.toLowerCase(),
        intervalCount: payment.intervalCount ?? 1,
        next: financeCalendarDate(
          payment.nextOccurrenceAt,
          payment.scheduleTimezone,
        ),
        status: payment.status.toLowerCase(),
        necessity:
          payment.necessity === "REQUIRED"
            ? "essential"
            : payment.necessity === "DISCRETIONARY"
              ? "desired"
              : "optional",
      })),
    debts: (obligations?.debts.items ?? [])
      .filter((debt) => debt.status === "OPEN")
      .map((debt) => debtSnapshot(debt, profile.timezone)),
    settledDebts: (obligations?.debts.items ?? [])
      .filter((debt) => debt.status === "SETTLED")
      .map((debt) => debtSnapshot(debt, profile.timezone)),
    investments: (obligations?.investments.items ?? [])
      .filter((investment) => investment.status !== "ARCHIVED")
      .map((investment) => ({
        id: investment.id,
        name: investment.name,
        description: investment.description || "",
        emoji: investment.customTypeEmoji || "📈",
        currency: investment.currency,
        status: investment.status.toLowerCase(),
        startedAt: investment.startedAt.slice(0, 10),
        closedAt: investment.closedAt?.slice(0, 10) || "",
        invested: Number(investment.totalInvested),
        returned: Number(investment.totalReturned),
        value: Number(investment.currentValue),
        events: [],
      })),
    dashboard,
    cursors: {
      transactions: transactions.nextCursor ?? null,
      activity: transactions.nextCursor ?? transfers?.nextCursor ?? null,
      transferHistory: transfers?.nextCursor ?? null,
      debts: obligations?.debts.nextCursor ?? null,
      recurring: obligations?.regularPayments.nextCursor ?? null,
      investments: obligations?.investments.nextCursor ?? null,
    },
  };
}
