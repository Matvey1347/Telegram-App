import { QueryClient } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AxiosError } from "axios";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { Transaction } from "@/lib/api";
import { ToastProvider } from "@/providers/toast-provider";
import { LinkedAdSaleTransactionModal } from "./linked-ad-sale-transaction";
import type { FinanceEditor } from "./finance-overview-editors";
import { useFinanceEditorSubmit } from "./use-finance-editor-submit";

function transaction(updatedAt: string): Transaction & { adSalePayment: NonNullable<Transaction["adSalePayment"]> } {
  return {
    id: "t1", accountId: "a", type: "income", amount: 5, currency: "USD", exchangeRateToPrimary: 1,
    amountInPrimaryCurrency: 5, category: "Revenue", description: "Invoice", date: "2026-12-01T00:00:00.000Z",
    adSalePayment: {
      id: "p", updatedAt, saleId: "s", saleTitle: "Deal", paidAt: "2026-12-01T00:00:00.000Z",
      status: "ACTIVE", kind: "payment", allocations: [], unallocatedAmount: 0, externalCashDateRecognition: false,
    },
  } as never;
}

function conflict() {
  return new AxiosError("conflict", "ERR_BAD_REQUEST", undefined, undefined, { status: 409 } as never);
}

function Harness({ client, save, initial }: {
  client: QueryClient;
  save: (value: unknown) => Promise<unknown>;
  initial: Transaction & { adSalePayment: NonNullable<Transaction["adSalePayment"]> };
}) {
  const [editor, setEditor] = useState<FinanceEditor>({ kind: "transaction", item: initial });
  const { submit, pending } = useFinanceEditorSubmit({ client, save: (_target, value) => save(value), setEditor });
  if (!editor || editor.kind !== "transaction" || !editor.item?.adSalePayment) return <p>closed</p>;
  return (
    <LinkedAdSaleTransactionModal
      key={editor.item.id}
      transaction={{ ...editor.item, adSalePayment: editor.item.adSalePayment }}
      saving={pending}
      onClose={() => setEditor(null)}
      onSubmit={(values) => void submit(editor, values)}
    />
  );
}

function setup(save: (value: unknown) => Promise<unknown>) {
  const client = new QueryClient();
  render(<ToastProvider><Harness client={client} save={save} initial={transaction("v1")} /></ToastProvider>);
  fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Edited note" } });
  return client;
}

describe("useFinanceEditorSubmit", () => {
  it("shows the loader while saving and closes the window on success", async () => {
    let release!: () => void;
    const save = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
    setup(save);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(document.querySelector("[data-modal-loader]")).not.toBeNull());
    expect(screen.getByRole("button", { name: "Close" })).toBeDisabled();
    release();
    await screen.findByText("closed");
  });

  it("keeps the window open with the typed description and no loader when saving fails", async () => {
    setup(vi.fn().mockRejectedValue(new Error("Server said no")));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(document.querySelector("[data-modal-loader]")).toBeNull());
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByLabelText("Description")).toHaveValue("Edited note");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("keeps the window and description on a stale payment (409) and retries with the reloaded version", async () => {
    const save = vi.fn().mockRejectedValueOnce(conflict()).mockResolvedValueOnce(undefined);
    const client = setup(save);
    client.setQueryData(["transactions", "list"], { items: [transaction("v2")] });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(document.querySelector("[data-modal-loader]")).toBeNull());
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByLabelText("Description")).toHaveValue("Edited note");
    expect(save).toHaveBeenLastCalledWith({ description: "Edited note", expectedUpdatedAt: "v1" });
    await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(save).toHaveBeenLastCalledWith({ description: "Edited note", expectedUpdatedAt: "v2" }),
    );
    await screen.findByText("closed");
  });
});
