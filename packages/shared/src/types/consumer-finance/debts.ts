import type {
  ConsumerFinanceAccountSummary,
  ConsumerFinanceTransaction,
} from "./ledger";
import type { ResolvedEmoji } from "../resolved-emoji";

export type ConsumerFinanceDebtDirection = "I_OWE" | "OWED_TO_ME";
export type ConsumerFinanceDebtStatus = "OPEN" | "SETTLED";

export type ConsumerFinanceDebt = {
  id: string;
  direction: ConsumerFinanceDebtDirection;
  status: ConsumerFinanceDebtStatus;
  name: string;
  iconPresentation: ResolvedEmoji;
  amount: string;
  /** Derived from the selected account and never supplied by the client. */
  currency: string;
  accountId: string;
  account: ConsumerFinanceAccountSummary;
  dueAt: string;
  /** Timezone that gives the due instant its calendar-date meaning. */
  scheduleTimezone: string;
  note?: string | null;
  isOverdue: boolean;
  settledAt?: string | null;
  settlementTransactionId?: string | null;
  /** New receipt-backed history prevents editing/deleting its source debt. */
  hasSettlementHistory?: boolean;
  /** Latest settlements, newest first. */
  settlements?: ConsumerFinanceDebtSettlementEntry[];
  originTransactionId?: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
};

export type ConsumerFinanceDebtSettlementEntry = {
  id: string;
  amount: string;
  occurredAt: string;
  /** Opposite debt of a non-cash offset; null when money moved. */
  counterDebt: { id: string; name: string } | null;
};

export type ConsumerFinanceSharedExpenseInput = {
  accountId: string;
  categoryId?: string;
  amount: string;
  /**
   * Optional cross-check. The server derives the own share as the paid amount
   * minus the participant shares and rejects a different value.
   */
  ownShare?: string;
  description?: string;
  occurredAt: string;
  necessity?: "UNSPECIFIED" | "REQUIRED" | "DISCRETIONARY";
  participants: Array<{
    /** Existing receivable to increase by this participant's share. */
    debtId?: string;
    name: string;
    /** Full participant share in the expense account's currency. */
    amount: string;
    /** Profile-local calendar date in YYYY-MM-DD format. */
    dueDate: string;
  }>;
};

export type ConsumerFinanceExpenseParticipant =
  Omit<ConsumerFinanceSharedExpenseInput["participants"][number], "dueDate"> & {
    dueDate?: string;
    /** Existing participant debt originally created by this expense. */
    originatedDebtId?: string;
    /** Money already received, in the receiving account's currency. */
    refund?: { accountId: string; amount: string };
  };

export type ConsumerFinanceRefundableExpenseInput = Omit<ConsumerFinanceSharedExpenseInput, "participants"> & {
  participants: ConsumerFinanceExpenseParticipant[];
};

export type ConsumerFinanceSharedExpense = {
  transaction: ConsumerFinanceTransaction;
  debts: ConsumerFinanceDebt[];
};

export type ConsumerFinanceDebtInput = {
  direction: ConsumerFinanceDebtDirection;
  name: string;
  emoji?: string | null;
  amount: string;
  accountId: string;
  /** On creation, record the corresponding cash movement in the account. Defaults to true. */
  recordTransaction?: boolean;
  /** Profile-local calendar date in YYYY-MM-DD format. */
  dueDate: string;
  note?: string | null;
};

export type ConsumerFinanceDebtQuery = {
  id?: string;
  status?: ConsumerFinanceDebtStatus;
  cursor?: string;
  limit?: number;
};

export type ConsumerFinanceDebtPage = {
  items: ConsumerFinanceDebt[];
  nextCursor: string | null;
};

export type ConsumerFinanceDebtSettlement = {
  debt: ConsumerFinanceDebt;
  transaction: ConsumerFinanceTransaction;
  duplicate: boolean;
};

export type ConsumerFinanceDebtSettlementInput = {
  /** Stable across retries of this one settlement command. */
  clientCommandId: string;
  accountId?: string;
  amount?: string;
  /** Profile-local calendar date in YYYY-MM-DD format. */
  settlementDate?: string;
};

/** Reduces two opposite debts in one currency by the same amount, without cash. */
export type ConsumerFinanceDebtOffsetInput = {
  /** Stable across retries of this one offset command. */
  clientCommandId: string;
  counterDebtId: string;
  amount: string;
  /** Versions the user saw; a debt changed since then rejects the offset. */
  debtVersion: number;
  counterDebtVersion: number;
};

export type ConsumerFinanceDebtOffset = {
  debt: ConsumerFinanceDebt;
  counterDebt: ConsumerFinanceDebt;
  duplicate: boolean;
};
