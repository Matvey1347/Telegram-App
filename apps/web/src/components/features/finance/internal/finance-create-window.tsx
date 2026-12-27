"use client";

import { useState } from "react";
import { useAuth } from "@/hooks/use-auth";
import { FinanceOverviewEditors, type FinanceEditor } from "./finance-overview-editors";
import { useFinanceEditors } from "./use-finance-editors";

/** «Финансы» over any page: the expense, income and transfer window of the Finance page, with its loaders and saving. */
export function FinanceCreateWindow({ onClose }: { onClose: () => void }) {
  const { workspace } = useAuth();
  const [editor, setEditor] = useState<FinanceEditor>({ kind: "money" });
  const { categoryList, allAccounts, transactionMembers, submit, saving } = useFinanceEditors(editor, (next) => {
    setEditor(next);
    // The save hook closes the window by clearing the editor.
    if (next === null) onClose();
  });
  return (
    <FinanceOverviewEditors
      v2
      editor={editor}
      timezone={workspace?.timezone}
      saving={saving}
      categoryType="expense"
      currencies={[]}
      retryAccounts={allAccounts.isError && !allAccounts.isFetching ? () => void allAccounts.refetch() : undefined}
      accountsReady={allAccounts.isSuccess && !allAccounts.isFetching}
      accounts={allAccounts.data ?? []}
      categories={categoryList.data}
      members={transactionMembers.data ?? []}
      onClose={onClose}
      onSubmit={submit}
    />
  );
}
