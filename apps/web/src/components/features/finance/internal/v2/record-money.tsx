import { useState } from "react";
import type { TransferFormValues } from "../finance-overview-modals";
import type { InternalTransactionValues, TransactionModalProps } from "../transaction-modal";
import { RecordTransaction, RecordTransfer, type MoneyKind, type MoneyValues } from "./forms";

/** What both forms ask for moves with the member; what only one of them has waits there for the way back. */
function carry(to: MoneyKind, { transaction, transfer }: MoneyValues): MoneyValues {
  if (to === "transfer") {
    const { type, accountId, amount, date, description } = transaction ?? {};
    const [own, other] = type === "income" ? ["toAccountId", "fromAccountId"] as const : ["fromAccountId", "toAccountId"] as const;
    return { transaction, transfer: { ...transfer, fromAmount: amount || undefined, date, description,
      ...(accountId && { [own]: accountId, [other]: transfer?.[other] === accountId ? "" : transfer?.[other] ?? "" }) } };
  }
  const { fromAccountId, toAccountId, fromAmount, toAmount, date, description } = transfer ?? {};
  const [accountId, amount] = to === "income" ? [toAccountId, toAmount || fromAmount] : [fromAccountId, fromAmount];
  return { transfer, transaction: { ...transaction, type: to, accountId: accountId || transaction?.accountId || "", amount: amount || 0, date, description } };
}

/** "Finance" of the "＋" menu: expense, income and transfer in one window, starting with an expense. */
export function RecordMoney({ onSubmit, ...props }: Omit<TransactionModalProps, "onSubmit" | "title" | "initial" | "initialType"> & {
  onSubmit: (kind: "transaction" | "transfer", value: InternalTransactionValues | TransferFormValues) => void;
}) {
  const [{ kind, values }, setState] = useState<{ kind: MoneyKind; values: MoneyValues }>({ kind: "expense", values: { transaction: {} } });
  const tab = { values, leave: (next: MoneyKind, left: MoneyValues) => setState({ kind: next, values: carry(next, left) }) };
  return kind === "transfer"
    ? <RecordTransfer {...props} tab={tab} onSubmit={(value) => onSubmit("transfer", value)} />
    : <RecordTransaction {...props} initialType={kind} tab={tab} onSubmit={(value) => onSubmit("transaction", value)} />;
}
