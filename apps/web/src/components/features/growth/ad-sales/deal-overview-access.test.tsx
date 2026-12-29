import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WORKSPACE_ROLE_PRESETS, type TelegramAdSale } from "@telegram-system/shared";
import { describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/providers/toast-provider";
import { SaleDetailsModal } from "./ad-sales-sale-details-modal";

const auth = vi.hoisted(() => ({ access: undefined as { isOwner: boolean; permissionKeys: readonly string[] } | undefined }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { id: "w", access: auth.access } }) }));
vi.mock("@/components/features/workspace/member-select", () => ({ MemberSelect: () => null }));

const sale = {
  id: "deal", advertiserId: null, sellerMemberId: null, assignedMemberId: null, status: "CONFIRMED", origin: "DIRECT", advertiserName: "Client",
  totalAgreedAmount: "100", totalPaidAmount: "40", outstandingAmount: "60", settlementCurrency: "UAH",
  placements: [{ id: "p", status: "RESERVED", telegramChannelId: "channel", currency: "UAH",
    agreedPrice: "100", scheduledAt: "2026-12-01T10:00:00Z", timezone: "UTC" }],
  payments: [{ id: "receipt", accountId: "cash", status: "ACTIVE", amount: "40",
    currency: "UAH", paidAt: "2026-12-01T10:00:00Z", allocations: [] }],
} as unknown as TelegramAdSale;

function open(access: typeof auth.access) {
  auth.access = access;
  return render(
    <QueryClientProvider client={new QueryClient()}><ToastProvider>
      <SaleDetailsModal open onClose={vi.fn()} sale={sale} accounts={[]} channels={[{ id: "channel", title: "Psychology" } as never]}
        productsByChannelId={{}} settings={undefined} rates={undefined} onSave={vi.fn()} onAction={vi.fn()}
        onCreatePayment={vi.fn()} onDeletePayment={vi.fn()} onChangeCurrency={vi.fn()} />
    </ToastProvider></QueryClientProvider>,
  );
}
const can = (...permissionKeys: string[]) => ({ isOwner: false, permissionKeys: ["adSales.sales.view", ...permissionKeys] });
const button = (name: string | RegExp) => screen.queryByRole("button", { name });
const transaction = /transaction|payment/i;

describe("the classic deal card", () => {
  it("shows an investor the figures of the deal and nothing to press but close", () => {
    const investor = WORKSPACE_ROLE_PRESETS.find((preset) => preset.id === "investor")!;
    for (const access of [{ isOwner: false, permissionKeys: investor.permissionKeys }, undefined]) {
      const { unmount } = open(access);
      expect(screen.getByText("Psychology")).toBeVisible();
      expect(screen.getByText(/40.*linked/)).toBeVisible();
      const enabled = screen.getAllByRole("button").filter((item) => !item.matches(":disabled"));
      expect(enabled.map((item) => item.getAttribute("aria-label") ?? item.textContent)).toEqual(["Close dialog"]);
      expect(button("Edit placement Psychology")).toBeNull();
      expect(button(/Save/)).toBeNull();
      unmount();
    }
  });

  it("lets a member without the payment right edit the deal but not its money", () => {
    open(can("adSales.sales.editOwn"));
    expect(button("Edit placement Psychology")).toBeVisible();
    expect(button(/Save/)).toBeEnabled();
    expect(button(transaction)).toBeNull();
  });

  it("keeps every action for whoever may edit and record money", () => {
    open(can("adSales.sales.editAny", "adSales.sales.registerPayment"));
    expect(button("Edit placement Psychology")).toBeVisible();
    expect(screen.getAllByRole("button", { name: transaction }).length).toBeGreaterThan(1);
  });
});
