"use client";

import type { QueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import type { Dispatch, SetStateAction } from "react";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import { useModalAction } from "@/hooks/use-modal-action";
import type { Transaction } from "@/lib/api";
import { accountKeys } from "@/lib/query-keys";
import { useOptionalI18n } from "@/providers/i18n-provider";
import type { FinanceEditor } from "./finance-overview-editors";
import { refreshLinkedAdSaleTransaction } from "./linked-ad-sale-transaction";
import { useUiText } from "@/i18n/ui-text";

type Target = Exclude<FinanceEditor, null>;

const messages: Record<Target["kind"], { saved: string; failed: string }> = {
  account: { saved: "Account saved", failed: "Failed to save account" },
  transaction: { saved: "Transaction saved", failed: "Failed to save transaction" },
  category: { saved: "Category saved", failed: "Failed to save category" },
  transfer: { saved: "Transfer saved", failed: "Failed to save transfer" },
  money: { saved: "Money saved", failed: "Failed to save money" },
};

function isStaleLinkedPayment(target: Target, error: unknown) {
  return target.kind === "transaction" && !!target.item?.adSalePayment &&
    isAxiosError(error) && error.response?.status === 409;
}

/** The refreshed copy of a linked transaction, read from the reloaded lists. */
function refreshedTransaction(client: QueryClient, id: string) {
  return client
    .getQueriesData<{ items?: Transaction[] }>({ queryKey: accountKeys.transactions() })
    .flatMap(([, data]) => data?.items ?? [])
    .find((item) => item.id === id && item.adSalePayment);
}

/**
 * Saves a Finance editor window: one compact alert, no loading toast. Success
 * closes the window; any failure leaves it open with the entered data. A
 * stale linked payment (409) also reloads the transaction behind the open
 * window so the retry uses the current version.
 */
export function useFinanceEditorSubmit({
  client,
  save,
  setEditor,
}: {
  client: QueryClient;
  save: (target: Target, value: unknown) => Promise<unknown>;
  setEditor: Dispatch<SetStateAction<FinanceEditor>>;
}) {
  const tx = useUiText();
  const action = useModalAction();
  const t = useOptionalI18n()?.t;
  const v2 = useIsV2();
  const submit = async (target: Target, value: unknown) => {
    const result = await action.run(() => save(target, value), {
      successMessage: v2 && t ? t("money.saved") : tx(messages[target.kind].saved),
      errorMessage: (error) =>
        isStaleLinkedPayment(target, error)
          ? tx("The advertising payment changed elsewhere. The transaction was reloaded; check it and save again.")
          : error instanceof Error
            ? error.message
            : tx(messages[target.kind].failed),
    });
    if (result.status === "success") {
      setEditor(null);
      return true;
    }
    if (
      result.status === "error" &&
      isStaleLinkedPayment(target, result.error) &&
      target.kind === "transaction" &&
      target.item?.adSalePayment
    ) {
      const { id, adSalePayment } = target.item;
      await refreshLinkedAdSaleTransaction(client, adSalePayment.saleId);
      const fresh = refreshedTransaction(client, id);
      if (fresh) setEditor({ kind: "transaction", item: fresh });
    }
    return false;
  };
  return { submit, pending: action.pending };
}
