import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Transaction } from "@/lib/api";
import { FinanceTransactionRow } from "./finance-overview-list-rows";
import { LinkedAdSaleTransactionModal } from "./linked-ad-sale-transaction";

function fixture(): Transaction & { adSalePayment: NonNullable<Transaction["adSalePayment"]> } {
  return {
    id: "receipt",
    accountId: "account",
    type: "income",
    amount: 600,
    currency: "PLN",
    exchangeRateToPrimary: 1,
    amountInPrimaryCurrency: 600,
    category: "Channel Advertising Revenue",
    description: "Invoice #1",
    date: "2026-12-01T20:00:00.000Z",
    adSalePayment: {
      id: "payment",
      updatedAt: "2026-12-01T20:01:00.000Z",
      saleId: "deal-id",
      saleTitle: "Winter campaign",
      paidAt: "2026-12-01T20:00:00.000Z",
      status: "ACTIVE",
      kind: "payment",
      allocations: [
        { placementId: "p1", channelId: "a", channelTitle: "Channel A", date: "2026-12-02T23:30:00.000Z", confirmed: true, recognized: true, status: "PUBLISHED", amount: 200, currency: "PLN" },
        { placementId: "p2", channelId: "b", channelTitle: "Channel B", date: "2026-12-05T12:00:00.000Z", confirmed: false, recognized: true, status: "SCHEDULED", amount: 200, currency: "PLN" },
        { placementId: "p3", channelId: "c", channelTitle: "Channel C", date: "2026-12-07T12:00:00.000Z", confirmed: false, recognized: false, status: "CANCELLED", amount: 100, currency: "PLN" },
      ],
      unallocatedAmount: 100,
    },
  };
}

describe("linked advertising transactions", () => {
  it("shows one value per amount in the selected currency in the transaction modal", () => {
    const transaction = fixture();
    transaction.displayAmount = { amount: "6600", currency: "UAH" };
    transaction.adSalePayment.displayUnallocatedAmount = { amount: "1100", currency: "UAH" };
    transaction.adSalePayment.allocations = transaction.adSalePayment.allocations.map((allocation) => ({
      ...allocation,
      displayAmount: { amount: String(allocation.amount * 11), currency: "UAH" },
    }));
    render(<LinkedAdSaleTransactionModal transaction={transaction} onClose={vi.fn()} onSubmit={vi.fn()} />);

    expect(screen.getByText("6,600.00 ₴")).toBeInTheDocument();
    expect(screen.getAllByText("2,200.00 ₴")).toHaveLength(2);
    expect(screen.getByText(/Unrecognized cash:/)).toHaveTextContent("1,100.00 ₴");
    expect(screen.queryByText(/zł/)).toBeNull();
  });

  it("shows allocated placement dates and actual cash date on the Finance row, without allowing deletion", async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    const onEdit = vi.fn();
    render(<FinanceTransactionRow transaction={fixture()} timezone="Europe/Warsaw" onDelete={onDelete} onEdit={onEdit} />);
    expect(screen.getByRole("link", { name: "Winter campaign" })).toHaveAttribute("href", "/ad-sales/sales?saleId=deal-id");
    expect(screen.getByText("Revenue: 03/12/2026, 05/12/2026")).toBeVisible();
    expect(screen.getByText(/Paid: 01\/12\/2026.*scheduled revenue.*Unrecognized cash/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Edit transaction" }));
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Delete")).not.toBeInTheDocument();
    expect(onDelete).not.toHaveBeenCalled();
  });

  it("submits only description and links to the authoritative payment edit workflow", async () => {
    const user = userEvent.setup();
    const save = vi.fn();
    render(<LinkedAdSaleTransactionModal transaction={fixture()} timezone="Europe/Warsaw" onClose={vi.fn()} onSubmit={save} />);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("link", { name: "Winter campaign" })).toHaveAttribute("href", "/ad-sales/sales?saleId=deal-id");
    expect(within(dialog).getByText("03/12/2026 · Published")).toBeVisible();
    expect(within(dialog).getByText("05/12/2026 · Scheduled")).toBeVisible();
    expect(within(dialog).getByText("07/12/2026 · Not recognized")).toBeVisible();
    expect(within(dialog).getByText(/Unrecognized cash:/)).toBeVisible();
    expect(within(dialog).queryByText("Revenue channel")).not.toBeInTheDocument();
    const input = within(dialog).getByRole("textbox", { name: "Description" });
    await user.clear(input);
    await user.type(input, "Corrected invoice note");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(save).toHaveBeenCalledExactlyOnceWith({ description: "Corrected invoice note", expectedUpdatedAt: "2026-12-01T20:01:00.000Z" });
  });

  it("keeps a legacy ledger/payment date mismatch visible for review", () => {
    const transaction = fixture();
    transaction.date = "2026-12-02T20:00:00.000Z";
    render(<FinanceTransactionRow transaction={transaction} timezone="Europe/Warsaw" onDelete={vi.fn()} onEdit={vi.fn()} />);
    expect(screen.getByText(/Paid: 01\/12\/2026/)).toBeVisible();
    expect(screen.getByText("Ledger date: 02/12/2026 · Requires review")).toBeVisible();
  });

  it("identifies valid cash-date recognition for completed external deals", () => {
    const transaction = fixture();
    transaction.adSalePayment.allocations = [];
    transaction.adSalePayment.unallocatedAmount = 0;
    transaction.adSalePayment.externalCashDateRecognition = true;
    render(<LinkedAdSaleTransactionModal transaction={transaction} onClose={vi.fn()} onSubmit={vi.fn()} />);
    expect(screen.getByText(/External advertising: recognized on the actual payment date/)).toBeVisible();
    expect(screen.queryByText(/No allocated placements/)).not.toBeInTheDocument();
  });

  it("does not offer editing for a reversed receipt", () => {
    const transaction = fixture();
    transaction.adSalePayment.kind = "reversal";
    transaction.adSalePayment.status = "VOIDED";
    render(<LinkedAdSaleTransactionModal transaction={transaction} onClose={vi.fn()} onSubmit={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "Transaction details" })).toBeVisible();
    expect(screen.getByText("Payment reversal")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Description" })).toHaveAttribute("readonly");
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  });
});
