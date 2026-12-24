import type { ResolvedEmoji } from "../resolved-emoji";
import type { ConsumerFinanceExpenseParticipant } from "./debts";

export type ConsumerFinanceAccountType = "CASH" | "CARD" | "SAVINGS" | "OTHER";
export type ConsumerFinanceTransactionType = "INCOME" | "EXPENSE";
export type ConsumerFinanceTransactionPurpose =
  | "ORDINARY"
  | "REIMBURSEMENT"
  | "PASS_THROUGH"
  | "DEBT_REPAYMENT"
  | "INVESTMENT_CONTRIBUTION"
  | "INVESTMENT_RETURN";
export type ConsumerFinanceExpenseNecessity =
  | "UNSPECIFIED"
  | "REQUIRED"
  | "DISCRETIONARY";
export type ConsumerFinanceTransactionSource =
  | "CHAT"
  | "MINI_APP"
  | "AI"
  | "RECEIPT";

/** A current conversion supplied by the API for display only. */
export type ConsumerFinanceBalanceEquivalent = {
  amount: string;
  currency: string;
  rate: string;
  rateAsOf?: string | null;
};

export type ConsumerFinanceAccount = {
  id: string;
  name: string;
  iconPresentation: ResolvedEmoji;
  type: ConsumerFinanceAccountType;
  /** The account's native ISO currency and balance. */
  currency: string;
  openingBalance: string;
  balance: string;
  /** The profile currency used to present the optional current equivalent. */
  defaultCurrency: string;
  equivalentBalance?: ConsumerFinanceBalanceEquivalent | null;
  archivedAt?: string | null;
};

export type ConsumerFinanceAccountSummary = Pick<
  ConsumerFinanceAccount,
  "id" | "name" | "currency" | "iconPresentation"
>;

export type ConsumerFinanceCategory = {
  id: string;
  parentId?: string | null;
  name: string;
  iconPresentation: ResolvedEmoji;
  key?: string | null;
  type: ConsumerFinanceTransactionType;
  necessity?: ConsumerFinanceExpenseNecessity;
  archivedAt?: string | null;
};

export type ConsumerFinanceCategorySummary = Pick<
  ConsumerFinanceCategory,
  "id" | "name" | "key" | "type" | "iconPresentation"
>;

/** A named image available for reuse only inside the current Finance profile. */
export type ConsumerFinanceCustomIcon = {
  id: string;
  name: string;
  imageUrl: string;
};

/** Immutable valuation captured at transaction write time. */
export type ConsumerFinanceValuationSnapshot = {
  currency: string;
  amount: string;
  exchangeRate: string;
  rateAt?: string | null;
};

export type ConsumerFinanceTransaction = {
  id: string;
  accountId: string;
  categoryId?: string | null;
  type: ConsumerFinanceTransactionType;
  purpose: ConsumerFinanceTransactionPurpose;
  amount: string;
  /** Amount that belongs in income/expense analytics; cash balance always uses amount. */
  economicAmount?: string;
  currency: string;
  necessity?: ConsumerFinanceExpenseNecessity;
  valuationSnapshot?: ConsumerFinanceValuationSnapshot | null;
  occurredAt: string;
  description?: string | null;
  /** Compact purchase context allowed in history; item rows remain detail-only. */
  merchantDisplay?: string | null;
  merchantNormalized?: string | null;
  source?: ConsumerFinanceTransactionSource;
  recurringPaymentId?: string | null;
  /** Source debt for a receipt-linked settlement, including partial installments. */
  debtSettlementDebtId?: string | null;
  originatedDebtId?: string;
  debtGrowths?: { debtId: string; name: string; amount: string }[];
  refundOfId?: string;
  sharedParticipants?: ConsumerFinanceExpenseParticipant[];
  refunds?: {
    id: string;
    name: string;
    accountId: string;
    accountName: string;
    currency: string;
    amount: string;
    amountInExpenseCurrency: string;
  }[];
  itemCount?: number;
  /** Equal category parts of one expense; present only when they add up to `amount`. */
  splits?: { categoryId: string | null; amount: string }[];
  account?: ConsumerFinanceAccountSummary;
  category?: ConsumerFinanceCategorySummary | null;
};

/** Line-item data is deliberately absent from transaction collections. */
export type ConsumerFinanceTransactionItem = {
  id: string;
  displayName: string;
  normalizedName?: string | null;
  quantity?: string | null;
  unitPrice?: string | null;
  totalAmount: string;
  currency: string;
  category?: { id: string; name: string; key?: string | null } | null;
  metadata?: Record<string, unknown> | null;
};

/** Loaded only after an explicit detail action; never per history row. */
export type ConsumerFinanceTransactionDetail = ConsumerFinanceTransaction & {
  items: ConsumerFinanceTransactionItem[];
};

export type ConsumerFinanceHistoryQuery = {
  cursor?: string;
  limit?: number;
  type?: ConsumerFinanceTransactionType;
  accountId?: string;
  categoryId?: string;
  from?: string;
  to?: string;
  search?: string;
};

export type ConsumerFinanceHistoryPage = {
  items: ConsumerFinanceTransaction[];
  nextCursor: string | null;
};

/** Currency and conversion rate are derived by the backend from accountId. */
export type ConsumerFinanceTransactionInput = {
  accountId: string;
  categoryId?: string;
  type: ConsumerFinanceTransactionType;
  amount: string;
  /** Defaults to amount for ordinary operations and to zero for balance-only movements. */
  economicAmount?: string;
  purpose?: Extract<
    ConsumerFinanceTransactionPurpose,
    "ORDINARY" | "REIMBURSEMENT" | "PASS_THROUGH" | "DEBT_REPAYMENT"
  >;
  necessity?: ConsumerFinanceExpenseNecessity;
  description?: string;
  merchantDisplay?: string;
  /** Optional product detail is retained identically for every tier. */
  items?: Array<{
    displayName: string;
    quantity?: string;
    unitPrice?: string;
    totalAmount: string;
    currency: string;
    categoryId?: string;
  }>;
  occurredAt: string;
};

export type ConsumerFinanceAccountInput = {
  name: string;
  emoji?: string | null;
  type: ConsumerFinanceAccountType;
  currency: string;
  openingBalance?: string;
};

export type ConsumerFinanceAccountUpdate = Pick<
  ConsumerFinanceAccountInput,
  "name" | "type" | "emoji" | "currency"
>;

export type ConsumerFinanceCategoryInput = {
  name: string;
  emoji?: string | null;
  type: ConsumerFinanceTransactionType;
  parentId?: string;
  necessity?: ConsumerFinanceExpenseNecessity;
};

export type ConsumerFinanceCategoryUpdate = {
  name: string;
  emoji?: string | null;
  type: ConsumerFinanceTransactionType;
  parentId?: string | null;
  necessity?: ConsumerFinanceExpenseNecessity;
};

export type ConsumerFinanceArchiveResult = { archived: true };
export type ConsumerFinanceDeleteResult = { deleted: true; undoable?: boolean };
export type ConsumerFinanceUndoResult = {
  undone: true;
  duplicate: boolean;
  transaction?: ConsumerFinanceTransaction;
};

export type ConsumerFinanceBalanceSummary = {
  amount: string;
  currency: string;
  includedAccountCount: number;
  excludedAccounts: Array<{
    accountId: string;
    name: string;
    balance: string;
    currency: string;
    reason: "RATE_UNAVAILABLE";
  }>;
};

export type ConsumerFinanceLegacyFallback = {
  transactionCount: number;
  /** Native amounts grouped by recorded currency; never a cross-currency total. */
  nativeAmounts: Array<{ currency: string; amount: string }>;
  reason: "UNKNOWN_HISTORICAL_DEFAULT_CURRENCY";
};
