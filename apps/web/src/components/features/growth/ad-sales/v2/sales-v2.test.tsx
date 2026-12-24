import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type { TelegramAdSale, TelegramAdSaleListItem } from "@telegram-system/shared";
import { ToastProvider } from "@/providers/toast-provider";
import { hasActiveCountdown } from "../ad-sales-sales-tab";
import { DealOverviewV2 } from "./deal-overview-v2";
import { SalesListV2 } from "./sales-list-v2";

vi.mock("@/components/features/workspace/member-select", () => ({ MemberSelect: () => <p>Seller field</p> }));
vi.mock("@/components/features/growth/crm/crm-client-field", () => ({ CrmClientField: () => <p>Client field</p> }));
vi.mock("../deal-finance-transaction", () => ({ DealFinanceTransaction: () => <p>Payments block</p> }));

const placement = (id: string, scheduledAt: string) => ({
  id, telegramChannelId: id, scheduledAt, timezone: "UTC", status: "DRAFT", agreedPrice: "10", currency: "USD",
});
const sale = (id: string, name: string, day: string, paid: string, outstanding: string) => ({
  id, advertiserName: name, status: "DRAFT", origin: null, settlementCurrency: "USD",
  totalAgreedAmount: "10", totalPaidAmount: paid, outstandingAmount: outstanding,
  placements: [placement(`${id}-p`, `${day}T10:00:00.000Z`)],
}) as unknown as TelegramAdSaleListItem;

const wrap = (node: React.ReactNode) => render(
  <QueryClientProvider client={new QueryClient()}><ToastProvider>{node}</ToastProvider></QueryClientProvider>,
);

describe("SalesListV2", () => {
  it("groups deals by publication day, newest first, with payment status and row actions", () => {
    const onOpenSale = vi.fn();
    wrap(<SalesListV2
      sales={[sale("a", "Ann", "2026-03-01", "10", "0"), sale("b", "Bob", "2026-03-02", "0", "10"), sale("c", "Cat", "2026-03-01", "4", "6")]}
      channels={[]} loading={false} error={null} page={1} pageSize={20} search="" settings={undefined} rates={undefined}
      onPageChange={vi.fn()} onPageSizeChange={vi.fn()} onSearchChange={vi.fn()} onOpenSale={onOpenSale} onDeleteSale={vi.fn()}
    />);
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual([
      expect.stringContaining("02/03/2026"), expect.stringContaining("01/03/2026"),
    ]);
    expect(screen.getByText("Money received")).toBeInTheDocument();
    expect(screen.getByText("Not paid")).toBeInTheDocument();
    expect(screen.getByText("Partially received")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open deal Bob" }));
    expect(onOpenSale).toHaveBeenCalledWith("b");
    fireEvent.click(screen.getByRole("button", { name: "Actions for Bob" }));
    for (const name of ["Edit deal", "Send confirmation to bot", "Delete deal"]) {
      expect(screen.getByRole("menuitem", { name })).toBeInTheDocument();
    }
  });
});

describe("sales list countdown", () => {
  it("ticks only while a linked post still waits for publication or deletion", () => {
    const linked = (extra: object) => [{ placements: [{ telegramPostId: "1", ...extra }] }] as unknown as TelegramAdSaleListItem[];
    expect(hasActiveCountdown(linked({}))).toBe(true);
    expect(hasActiveCountdown(linked({ publishedAt: "2020-01-01T00:00:00Z", plannedDeleteAt: "2020-01-02T00:00:00Z" }))).toBe(false);
  });
});

describe("SalesListV2 timer", () => {
  it("stops the one-second timer once the last countdown has run out", () => {
    vi.useFakeTimers({ now: new Date("2026-03-01T10:00:00.000Z") });
    const running = sale("a", "Ann", "2026-03-01", "0", "10");
    Object.assign(running.placements[0], { telegramPostId: "1", publishedAt: "2026-03-01T09:00:00.000Z", plannedDeleteAt: "2026-03-01T10:00:02.000Z" });
    const interval = vi.spyOn(window, "setInterval");
    const clear = vi.spyOn(window, "clearInterval");
    wrap(<SalesListV2 sales={[running]} channels={[]} loading={false} error={null} page={1} pageSize={20} search=""
      settings={undefined} rates={undefined} onPageChange={vi.fn()} onPageSizeChange={vi.fn()} onSearchChange={vi.fn()}
      onOpenSale={vi.fn()} onDeleteSale={vi.fn()} />);
    const call = interval.mock.calls.findIndex(([, ms]) => ms === 1_000);
    const timer = interval.mock.results[call].value;
    act(() => { vi.advanceTimersByTime(1_000); });
    expect(clear).not.toHaveBeenCalledWith(timer);
    act(() => { vi.advanceTimersByTime(2_000); });
    expect(clear).toHaveBeenCalledWith(timer);
    vi.useRealTimers();
  });
});

describe("DealOverviewV2", () => {
  it("shows placements, payments and client, keeps rare actions under More", async () => {
    const onAction = vi.fn(async () => undefined);
    const onSave = vi.fn(async () => undefined);
    const deal = sale("a", "Ann", "2026-03-01", "0", "10") as unknown as TelegramAdSale;
    wrap(<DealOverviewV2
      sale={deal} origin={deal.origin} sellerMemberId="" buyerContact="" kindSwitch={null} leadFields={null} pricingTotal={null}
      selectedAdvertiserId={null} selectedClient={null} channels={new Map()} payments={[]} accounts={[]} paymentOpen={false}
      productsByChannelId={{}} drafts={[]} onOrigin={vi.fn()} onSellerMember={vi.fn()} onBuyerContact={vi.fn()}
      onSelectAdvertiser={vi.fn()} onPlacement={vi.fn()} onApplyAll={vi.fn()} onTogglePayment={vi.fn()} onPayment={vi.fn()}
      onAction={onAction} onSave={onSave} saving={false} error=""
    />);
    expect(screen.getByText("Payments block")).toBeInTheDocument();
    expect(screen.getByText("Client field")).toBeInTheDocument();
    const more = screen.getByText("More actions").closest("details")!;
    expect(more.open).toBe(false);
    for (const text of ["Seller field", "Delete publications", "Campaign tracking"]) {
      expect(more).toHaveTextContent(text);
    }
    fireEvent.click(screen.getByRole("button", { name: "Delete publications" }));
    expect(onAction).toHaveBeenCalledWith("delete-publications");
    await waitFor(() => expect(screen.getByRole("button", { name: "Save changes" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(onSave).toHaveBeenCalled();
  });
});
