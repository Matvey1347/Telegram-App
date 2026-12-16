import { fireEvent, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { renderWithProviders } from "@/test/render-with-providers";
import { DealFinanceTransactionDeleteModal } from "./deal-finance-transaction-delete-modal";

function deferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function Harness({ onConfirm }: { onConfirm: (clear: boolean) => Promise<void> }) {
  const [open, setOpen] = useState(true);
  return open ? (
    <DealFinanceTransactionDeleteModal dealAmount="100" currency="USD" onClose={() => setOpen(false)} onConfirm={onConfirm} />
  ) : (
    <p>closed</p>
  );
}

function confirmDelete() {
  fireEvent.change(screen.getByPlaceholderText("finance transaction"), { target: { value: "finance transaction" } });
  fireEvent.click(screen.getByRole("button", { name: "Delete transaction" }));
}

describe("DealFinanceTransactionDeleteModal", () => {
  it("shows the body loader with a disabled footer while deleting and closes on success", async () => {
    const gate = deferred();
    renderWithProviders(<Harness onConfirm={() => gate.promise} />);
    confirmDelete();
    await waitFor(() => expect(document.querySelector("[data-modal-loader]")).not.toBeNull());
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(screen.queryByText("Deleting…")).toBeNull();
    gate.resolve();
    await screen.findByText("closed");
  });

  it("stays open with the typed confirmation and no loader when deleting fails", async () => {
    const gate = deferred();
    renderWithProviders(<Harness onConfirm={() => gate.promise} />);
    confirmDelete();
    await waitFor(() => expect(document.querySelector("[data-modal-loader]")).not.toBeNull());
    gate.reject(new Error("Server said no"));
    await waitFor(() => expect(document.querySelector("[data-modal-loader]")).toBeNull());
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("finance transaction")).toHaveValue("finance transaction");
    expect(screen.getByRole("button", { name: "Delete transaction" })).toBeEnabled();
  });
});
