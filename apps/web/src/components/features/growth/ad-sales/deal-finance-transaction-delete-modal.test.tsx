import { fireEvent, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/render-with-providers";
import { DealFinanceTransactionDeleteModal } from "./deal-finance-transaction-delete-modal";

function Harness({ onConfirm }: { onConfirm: (clear: boolean) => Promise<void> }) {
  const [open, setOpen] = useState(true);
  return open ? (
    <DealFinanceTransactionDeleteModal dealAmount="100" currency="USD" onClose={() => setOpen(false)} onConfirm={onConfirm} />
  ) : (
    <p>closed</p>
  );
}

describe("DealFinanceTransactionDeleteModal", () => {
  it("has no typed confirmation: one Delete button, the option defaults to keeping the deal value", async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    renderWithProviders(<Harness onConfirm={onConfirm} />);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await screen.findByText("closed");
    expect(onConfirm).toHaveBeenCalledWith(false);
  });

  it("passes the checked option", async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    renderWithProviders(<Harness onConfirm={onConfirm} />);
    expect(screen.getByLabelText("Also clear the deal value").parentElement?.querySelector("[data-shared-switch]"))
      .toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Also clear the deal value"));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith(true));
  });

  it("stays open and shows an error alert when deleting fails", async () => {
    renderWithProviders(<Harness onConfirm={() => Promise.reject(new Error("Server said no"))} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await screen.findByText("Server said no");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
