import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { TelegramAdSale } from "@telegram-system/shared";
import type { Account } from "@/lib/api";
import { RegisterPaymentForm } from "./register-payment-form";

const placement = (id: string, status: string) => ({
  id, status, currency: "USD", agreedPrice: "100", paidAllocatedAmount: "0", publishedAt: null,
});

describe("RegisterPaymentForm", () => {
  it("gives no share of a payment to a cancelled placement", async () => {
    const onSubmit = vi.fn(() => Promise.resolve());
    render(
      <RegisterPaymentForm
        sale={{
          id: "sale", settlementCurrency: "USD", outstandingAmount: "100", totalAgreedAmount: "200",
          placements: [placement("cancelled", "CANCELLED"), placement("waiting", "SCHEDULED")],
        } as unknown as TelegramAdSale}
        accounts={[{ id: "cash", name: "Cash", currency: "USD", isActive: true }] as unknown as Account[]}
        defaultCurrency="USD"
        onCancel={vi.fn()}
        onSubmit={onSubmit}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Create transaction" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      amount: 100,
      allocations: [{ placementId: "waiting", amount: 100 }],
    })));
  });
});
