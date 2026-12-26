"use client";

import dynamic from "next/dynamic";
import type {
  Account,
  Transaction,
  TransactionCategory,
  TransactionType,
  Transfer,
  WorkspaceMemberSelectOption,
} from "@/lib/api";

const RecordTransaction = dynamic(() => import("./v2/forms").then(m => m.RecordTransaction));
const RecordTransfer = dynamic(() => import("./v2/forms").then(m => m.RecordTransfer));
const RecordMoney = dynamic(() => import("./v2/record-money").then(m => m.RecordMoney));

const AccountModal = dynamic(
  () => import("./finance-overview-modals").then((module) => module.AccountModal),
  { loading: () => null },
);
const CategoryModal = dynamic(
  () =>
    import("./finance-overview-modals").then((module) => module.CategoryModal),
  { loading: () => null },
);
const TransferModal = dynamic(
  () =>
    import("./finance-overview-modals").then((module) => module.TransferModal),
  { loading: () => null },
);
const LinkedAdSaleTransactionModal = dynamic(
  () => import("./linked-ad-sale-transaction").then((module) => module.LinkedAdSaleTransactionModal),
  { loading: () => null },
);
const InternalTransactionModal = dynamic(
  () =>
    import("./transaction-modal").then(
      (module) => module.InternalTransactionModal,
    ),
  { loading: () => null },
);

export type FinanceEditor =
  | { kind: "account"; item?: Account }
  | { kind: "transaction"; item?: Transaction; type?: Transaction["type"] }
  | { kind: "category"; item?: TransactionCategory }
  | { kind: "transfer"; item?: Transfer }
  /** v2 only: a new expense, income or transfer, chosen inside the window. */
  | { kind: "money"; item?: undefined }
  | null;

type FinanceEditorTarget = Exclude<FinanceEditor, null>;

export function FinanceOverviewEditors({
  v2,
  editor,
  categoryType,
  currencies,
  accounts,
  categories,
  members,
  onClose,
  onSubmit,
  timezone,
  saving,
}: {
  v2?: boolean;
  editor: FinanceEditor;
  categoryType: TransactionType;
  currencies: string[];
  accounts: Account[];
  categories?: TransactionCategory[];
  members: WorkspaceMemberSelectOption[];
  onClose: () => void;
  onSubmit: (target: FinanceEditorTarget, value: unknown) => void;
  timezone?: string;
  saving?: boolean;
}) {
  if (!editor) return null;
  const TransactionForm = v2 ? RecordTransaction : InternalTransactionModal;
  const TransferForm = v2 ? RecordTransfer : TransferModal;

  return (
    <>
      {editor.kind === "account" ? (
        <AccountModal
          open
          v2={v2}
          initial={editor.item}
          currencies={currencies}
          saving={saving}
          onClose={onClose}
          onSubmit={(value) =>
            onSubmit(editor, {
              ...value,
              currency: value.currency.toUpperCase(),
              initialBalance: Number(value.initialBalance),
            })
          }
        />
      ) : null}
      {editor.kind === "transaction" && editor.item?.adSalePayment ? (
        <LinkedAdSaleTransactionModal
          key={editor.item.id}
          transaction={{ ...editor.item, adSalePayment: editor.item.adSalePayment }}
          timezone={timezone}
          saving={saving}
          onClose={onClose}
          onSubmit={(values) => onSubmit(editor, values)}
        />
      ) : editor.kind === "transaction" ? (
        <TransactionForm
          open
          title={editor.item ? "Edit transaction" : "Create transaction"}
          initial={editor.item}
          initialType={editor.type}
          accounts={accounts}
          categories={categories}
          members={members}
          saving={saving}
          onClose={onClose}
          onSubmit={(value) =>
            onSubmit(editor, { ...value, amount: Number(value.amount) })
          }
        />
      ) : null}
      {editor.kind === "money" ? (
        <RecordMoney open accounts={accounts} categories={categories} members={members} saving={saving}
          onClose={onClose} onSubmit={(kind, value) => onSubmit({ kind }, value)} />
      ) : null}
      {editor.kind === "category" ? (
        <CategoryModal
          open
          v2={v2}
          initial={editor.item}
          initialType={categoryType}
          saving={saving}
          onClose={onClose}
          onSubmit={(value) => onSubmit(editor, value)}
        />
      ) : null}
      {editor.kind === "transfer" ? (
        <TransferForm
          open
          initial={editor.item}
          accounts={accounts}
          saving={saving}
          onClose={onClose}
          onSubmit={(value) => onSubmit(editor, value)}
        />
      ) : null}
    </>
  );
}
