import { useMoneyDrafts } from "./money-drafts";
import type { FinanceEditor } from "../finance-overview-editors";
import type { TransferFormValues } from "../finance-overview-modals";
import type { InternalTransactionValues, TransactionModalProps } from "../transaction-modal";
import { RecordTransaction, RecordTransfer, type MoneyKind, type MoneyValues } from "./forms";

/** Which side of a transfer an expense or an income is. */
const SIDES = {
  expense: { account: "fromAccountId", other: "toAccountId", amount: "fromAmount" },
  income: { account: "toAccountId", other: "fromAccountId", amount: "toAmount" },
} as const;

/** What the member left on Expense or Income, as a transfer. Only what they changed there may touch a transfer already typed. */
function toTransfer({ transaction, transfer }: MoneyValues, entered: MoneyValues["transaction"]): MoneyValues["transfer"] {
  const { type = "expense", accountId, amount, date, description } = transaction ?? {};
  const side = SIDES[type];
  const next = { ...transfer, date, description };
  // One amount, not two sides, until the transfer has both its accounts or an amount.
  const twoSides = transfer?.fromAmount || transfer?.toAmount || (transfer?.fromAccountId && transfer.toAccountId);
  if (!twoSides) next.fromAmount = amount || undefined;
  else if ((amount || 0) !== (entered?.amount || 0)) next[side.amount] = amount || undefined;
  if (accountId && (!transfer || accountId !== entered?.accountId)) {
    next[side.account] = accountId;
    if (next[side.other] === accountId) next[side.other] = "";
  }
  return next;
}

/** What both forms ask for moves with the member; what only one of them has waits there for the way back. */
function carry(to: MoneyKind, left: MoneyValues, from: { kind: MoneyKind; values: MoneyValues }): MoneyValues {
  const transfer = from.kind === "transfer" ? left.transfer : toTransfer(left, from.values.transaction);
  const chosen = { from: false, to: false, ...left.chosen };
  const transaction = left.transaction;
  if (from.kind !== "transfer" && left.transactionChosen && transaction?.accountId &&
      (!left.transfer || transaction.accountId !== from.values.transaction?.accountId)) {
    const side = transaction.type === "income" ? "to" : "from";
    const other = side === "from" ? "to" : "from";
    chosen[side] = true;
    if (!transfer?.[side === "from" ? "toAccountId" : "fromAccountId"]) chosen[other] = false;
  }
  if (to === "transfer") return { ...left, transfer, chosen };
  const { [SIDES[to].account]: accountId, date, description } = transfer ?? {};
  const selected = chosen[to === "expense" ? "from" : "to"] || !left.transactionChosen ? accountId : undefined;
  const actualAccount = selected || left.transaction?.accountId || "";
  const amount = actualAccount === accountId ? transfer?.[SIDES[to].amount] || transfer?.fromAmount
    : actualAccount === transfer?.toAccountId ? transfer?.toAmount || transfer?.fromAmount
    : actualAccount === transfer?.fromAccountId ? transfer?.fromAmount : left.transaction?.amount;
  return { transfer, chosen, transactionChosen: left.transactionChosen, transaction: { ...left.transaction, type: to, accountId: actualAccount, amount: amount || 0, date, description } };
}

/** "Finance" of the "＋" menu: expense, income and transfer in one window, starting with an expense. */
export function RecordMoney({ onSubmit, editor, accountsReady = true, retryAccounts, ...props }: Omit<TransactionModalProps, "onSubmit" | "title" | "initial" | "initialType"> & {
  accountsReady?: boolean;
  retryAccounts?: () => void;
  editor?: Extract<FinanceEditor, { kind: "transaction" | "transfer" }>;
  onSubmit: (kind: "transaction" | "transfer", value: InternalTransactionValues | TransferFormValues) => void | Promise<boolean>;
}) {
  const transaction = editor?.kind === "transaction" ? editor.item : undefined;
  const transfer = editor?.kind === "transfer" ? editor.item : undefined;
  const start = editor?.kind === "transfer" ? "transfer" : transaction?.type ?? editor?.type ?? "expense";
  const session = useMoneyDrafts(editor ? editor.kind + ":" + (editor.item?.id ?? start) : "money", start, props.onClose, props.saving);
  if (session.picker) return session.picker;
  const { state, switchTab, update, close, clear } = session;
  const { kind, values } = state;
  const restored = session.restored;
  const accounts = restored ? props.accounts.filter(account => account.isActive || account.id === transaction?.accountId) : props.accounts;
  const originalId = transaction?.categoryId ?? transaction?.categoryRef?.id;
  const categories = restored && transaction && originalId && props.categories && !props.categories.some(c => c.id === originalId)
    ? [...props.categories, transaction.categoryRef ?? {
        id: originalId, type: transaction.type, name: transaction.category, isSystem: false,
      }]
    : props.categories;
  const tab = { values, update, activeDraft: session.activeDraft, restored, accountsReady, retryAccounts, standalone: !!editor,
    leave: (next: MoneyKind, left: MoneyValues) => switchTab({ kind: next, values: carry(next, left, state) }) };
  const submit = async (...args: Parameters<typeof onSubmit>) => {
    if (await onSubmit(...args)) clear();
  };
  return <>{kind === "transfer"
    ? <RecordTransfer {...props} accounts={accounts} initial={transfer} onClose={close} tab={tab} onSubmit={value => submit("transfer", value)} />
    : <RecordTransaction {...props} categories={categories} accounts={accounts} initial={transaction} onClose={close} initialType={kind} tab={tab} onSubmit={value => submit("transaction", value)} />}
    {session.exit}</>;
}
