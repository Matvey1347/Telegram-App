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
import { useUiText } from "@/i18n/ui-text";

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
  accountsReady, retryAccounts,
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
  accountsReady?: boolean;
  retryAccounts?: () => void;
  categories?: TransactionCategory[];
  members: WorkspaceMemberSelectOption[];
  onClose: () => void;
  onSubmit: (target: FinanceEditorTarget, value: unknown) => void | Promise<boolean>;
  timezone?: string;
  saving?: boolean;
}) {
  const tx = useUiText();
  if (!editor) return null;
  if (editor.kind === "money" || (v2 && (editor.kind === "transfer" || (editor.kind === "transaction" && !editor.item?.adSalePayment)))) {
    const target = editor.kind === "money" ? undefined : editor;
    return <RecordMoney open editor={target} accountsReady={accountsReady} retryAccounts={retryAccounts} accounts={accounts} categories={categories} members={members} saving={saving}
      onClose={onClose} onSubmit={(kind, value) => onSubmit(target ?? { kind }, value)} />;
  }

  return (
    <>
      {editor.kind === "account" ? (
        <AccountModal
          v2={v2}
          open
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
        <InternalTransactionModal
          open
          title={editor.item ? tx("Edit transaction") : tx("Create transaction")}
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
      {editor.kind === "category" ? (
        <CategoryModal
          v2={v2}
          open
          initial={editor.item}
          initialType={categoryType}
          saving={saving}
          onClose={onClose}
          onSubmit={(value) => onSubmit(editor, value)}
        />
      ) : null}
      {editor.kind === "transfer" ? (
        <TransferModal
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
