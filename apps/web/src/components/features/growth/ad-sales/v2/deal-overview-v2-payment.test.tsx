import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type { TelegramAdSale } from "@telegram-system/shared";
import type { Account } from "@/lib/api";
import { ToastProvider } from "@/providers/toast-provider";
import { DealOverviewV2 } from "./deal-overview-v2";

vi.mock("@/components/features/workspace/member-select", () => ({ MemberSelect: () => <p>Seller field</p> }));
vi.mock("@/components/features/growth/crm/crm-client-field", () => ({ CrmClientField: () => <p>Client field</p> }));

const deal = {
  id: "a", advertiserName: "Ann", status: "DRAFT", origin: null, settlementCurrency: "USD",
  totalAgreedAmount: "10", totalPaidAmount: "0", outstandingAmount: "10", payments: [],
  placements: [{ id: "p", telegramChannelId: "c", scheduledAt: "2026-03-01T10:00:00.000Z", timezone: "UTC",
    status: "DRAFT", agreedPrice: "10", paidAllocatedAmount: "0", currency: "USD" }],
} as unknown as TelegramAdSale;
const accounts = [{ id: "usd", name: "Card", currency: "USD", isActive: true }] as unknown as Account[];

describe("DealOverviewV2 payment", () => {
  it("opens the real payment form, keeps its draft through editing and sends that payment", async () => {
    const onCreatePayment = vi.fn(async () => undefined);
    function Card() {
      const [paymentOpen, setPaymentOpen] = useState(false);
      return <DealOverviewV2
        sale={deal} origin={deal.origin} sellerMemberId="" buyerContact="" kindSwitch={null} leadFields={null} pricingTotal={null}
        selectedAdvertiserId={null} selectedClient={null} channels={new Map()} payments={[]} accounts={accounts}
        paymentOpen={paymentOpen} onTogglePayment={() => setPaymentOpen((open) => !open)} onCreatePayment={onCreatePayment}
        productsByChannelId={{}} drafts={[]} onOrigin={vi.fn()} onSellerMember={vi.fn()} onBuyerContact={vi.fn()}
        onSelectAdvertiser={vi.fn()} onPlacement={vi.fn()} onApplyAll={vi.fn()} onPayment={vi.fn()}
        onAction={vi.fn(async () => undefined)} onSave={vi.fn(async () => undefined)} saving={false} error=""
      />;
    }
    render(<QueryClientProvider client={new QueryClient()}><ToastProvider><Card /></ToastProvider></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
    fireEvent.change(screen.getByLabelText("Amount (USD)"), { target: { value: "7" } });
    fireEvent.click(screen.getByRole("button", { name: /^Client: Ann/ }));
    fireEvent.click(screen.getByRole("button", { name: "Back to the deal" }));
    expect(screen.getByLabelText("Amount (USD)")).toHaveValue("7");
    fireEvent.click(screen.getByRole("button", { name: "Create transaction" }));
    await waitFor(() => expect(onCreatePayment).toHaveBeenCalledTimes(1));
    expect(onCreatePayment).toHaveBeenCalledWith(expect.objectContaining({
      accountId: "usd", amount: 7, currency: "USD", allocations: [{ placementId: "p", amount: 7 }],
    }));
  });
});
