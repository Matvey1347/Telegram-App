import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TelegramAdSale, TelegramAdSaleListItem } from "@telegram-system/shared";
import { workspaceMembersApi } from "@/lib/api";
import { ToastProvider } from "@/providers/toast-provider";
import { DealOverviewV2 } from "./deal-overview-v2";
import { SalesListV2 } from "./sales-list-v2";
import { SellAction } from "./sell-action";

vi.mock("@/components/features/workspace/member-select", () => ({ MemberSelect: ({ onChange }: { onChange: (id: string) => void }) =>
  <button type="button" onClick={() => onChange("m2")}>Seller field</button> }));
vi.mock("@/components/features/growth/crm/crm-client-field", () => ({ CrmClientField: ({ onSelect }: { onSelect: (advertiser: unknown) => void }) =>
  <button type="button" onClick={() => onSelect({ id: "b", displayName: "Bob" })}>Client field</button> }));
// Like the real block, the stand-in keeps the typed draft in its own state.
vi.mock("../deal-finance-transaction", () => ({ DealFinanceTransaction: ({ open }: { open: boolean }) =>
  <div><p>Payments block</p>{open && <input aria-label="Payment amount" defaultValue="" />}</div> }));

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

const listProps = {
  channels: [{ id: "a-p", title: "Alpha" }] as never, loading: false, error: null, page: 1, pageSize: 20, search: "",
  settings: undefined, rates: undefined, onPageChange: vi.fn(), onPageSizeChange: vi.fn(), onSearchChange: vi.fn(),
  onOpenSale: vi.fn(), onDeleteSale: vi.fn(),
};

describe("SalesListV2", () => {
  beforeEach(() => { vi.useFakeTimers({ now: new Date("2026-03-02T08:00:00.000Z"), toFake: ["Date"] }); });
  afterEach(() => { vi.useRealTimers(); });

  it("groups deals into today, upcoming and past, with payment status and row actions", () => {
    const onOpenSale = vi.fn();
    wrap(<SalesListV2 {...listProps} onOpenSale={onOpenSale} onCreateSale={vi.fn()} sales={[
      sale("a", "Ann", "2026-03-01", "10", "0"), sale("b", "Bob", "2026-03-02", "0", "10"),
      { ...sale("c", "Cat", "2026-03-05", "4", "6"), dealKind: "PLACEMENT" }, sale("d", "Dan", "2026-02-20", "0", "10"),
    ]} />);
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Today", "Upcoming", "Past"]);
    expect(screen.getAllByRole("button", { name: /^Open deal/ }).map((b) => b.textContent)).toEqual(["Bob", "Cat", "Ann", "Dan"]);
    // One payment closes a regular deal, so a smaller sum is not «partially received».
    expect(screen.getAllByText("Received")).toHaveLength(2);
    expect(screen.queryByText("Partially received")).toBeNull();
    expect(screen.getAllByText("Not paid")).toHaveLength(2);
    // The page's main button lives in the title row, never in the list beside the search.
    expect(screen.queryByRole("button", { name: "Sold an ad" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open deal Bob" }));
    expect(onOpenSale).toHaveBeenCalledWith("b");
    fireEvent.click(screen.getByRole("button", { name: "Actions for Bob" }));
    for (const name of ["Edit deal", "Send confirmation to bot", "Delete deal"]) {
      expect(screen.getByRole("menuitem", { name })).toBeInTheDocument();
    }
  });

  it("says in one line what a deal still lacks and when it runs", () => {
    const two = sale("a", "Ann", "2026-03-05", "0", "10");
    two.placements.push({ ...two.placements[0], id: "second" });
    const failed = sale("b", "Bob", "2026-03-02", "0", "10");
    Object.assign(failed.placements[0], { managedPostId: "m", managedPost: { status: "FAILED" } });
    wrap(<SalesListV2 {...listProps} sales={[two, failed, sale("c", "Cat", "2026-03-03", "0", "10")]} />);
    expect(screen.getByTestId("deal-facts-a")).toHaveTextContent("5 Mar 10:00 · 2 without a post · Alpha · 2 runs");
    expect(screen.getByTestId("deal-facts-b")).toHaveTextContent("10:00 · Unknown channel · publication failed");
    expect(screen.getByTestId("deal-facts-c")).toHaveTextContent("3 Mar 10:00 · no post · Unknown channel · starts in 1 d 2 h");
  });
});

describe("SalesListV2 one line", () => {
  beforeEach(() => { vi.useFakeTimers({ now: new Date("2026-03-02T08:00:00.000Z") }); });
  afterEach(() => { vi.useRealTimers(); });

  it("shows today's run time, not an earlier one, for a deal under Today", () => {
    const deal = sale("a", "Ann", "2026-03-01", "0", "10");
    deal.placements.push({ ...deal.placements[0], id: "today", scheduledAt: "2026-03-02T18:30:00.000Z" });
    wrap(<SalesListV2 {...listProps} sales={[deal]} />);
    expect(screen.getByTestId("deal-facts-a").textContent).toMatch(/^18:30 /);
  });

  it("ticks only while a single run still counts down", () => {
    const interval = vi.spyOn(window, "setInterval");
    const ticking = () => interval.mock.calls.some(([, ms]) => ms === 30_000);
    wrap(<SalesListV2 {...listProps} sales={[]} />);
    wrap(<SalesListV2 {...listProps} sales={[sale("p", "Past", "2026-03-01", "0", "10")]} />);
    const failed = sale("x", "Xi", "2026-03-05", "0", "10");
    Object.assign(failed.placements[0], { managedPostId: "m", managedPost: { status: "FAILED" } });
    wrap(<SalesListV2 {...listProps} sales={[failed]} />);
    expect(ticking()).toBe(false);
    wrap(<SalesListV2 {...listProps} sales={[sale("f", "Fut", "2026-03-05", "0", "10")]} />);
    expect(ticking()).toBe(true);
    interval.mockRestore();
  });
});

const overview = (deal: TelegramAdSale, extra: Partial<React.ComponentProps<typeof DealOverviewV2>> = {}) => (
  <DealOverviewV2
    sale={deal} origin={deal.origin} sellerMemberId="" buyerContact="" kindSwitch={null} leadFields={null} pricingTotal={null}
    selectedAdvertiserId={null} selectedClient={null} channels={new Map()} payments={[]} accounts={[]} paymentOpen={false}
    productsByChannelId={{}} drafts={[]} onOrigin={vi.fn()} onSellerMember={vi.fn()} onBuyerContact={vi.fn()}
    onSelectAdvertiser={vi.fn()} onPlacement={vi.fn()} onApplyAll={vi.fn()} onTogglePayment={vi.fn()} onPayment={vi.fn()}
    onAction={vi.fn(async () => undefined)} onSave={vi.fn(async () => undefined)} saving={false} error="" {...extra}
  />
);
const deal = (paid: string, outstanding: string) => sale("a", "Ann", "2026-03-01", paid, outstanding) as unknown as TelegramAdSale;

describe("DealOverviewV2", () => {
  it("heads the card with client, sum and payment status, and records a payment from there", () => {
    const onTogglePayment = vi.fn();
    wrap(overview(deal("0", "10"), { onTogglePayment }));
    expect(screen.getByRole("heading", { level: 3 })).toHaveTextContent("Ann");
    expect(screen.getByText("Not paid")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
    expect(onTogglePayment).toHaveBeenCalled();
  });

  it("opens the payment form and keeps what was typed there while the deal is edited", () => {
    function Card() {
      const [paymentOpen, setPaymentOpen] = useState(false);
      return overview(deal("0", "10"), { paymentOpen, onTogglePayment: () => setPaymentOpen((open) => !open) });
    }
    wrap(<Card />);
    fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Payment amount" }), { target: { value: "7" } });
    fireEvent.click(screen.getByRole("button", { name: /^Client: Ann/ }));
    fireEvent.click(screen.getByRole("button", { name: "Back to the deal" }));
    expect(screen.getByRole("textbox", { name: "Payment amount" })).toHaveValue("7");
  });

  it("says what is left of a partial payment and offers nothing to pay on a paid deal", () => {
    const { unmount } = wrap(overview(deal("4", "6")));
    expect(screen.getByText(/received .* left/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit payment" })).toBeInTheDocument();
    unmount();
    wrap(overview(deal("10", "0")));
    expect(screen.queryByRole("button", { name: /payment$/ })).not.toBeInTheDocument();
  });

  it("shows the client and seller picked in the edit view before they are saved", async () => {
    vi.spyOn(workspaceMembersApi, "select").mockResolvedValue([{ id: "m2", user: { name: "Sam" } }] as never);
    function Card() {
      const [advertiser, setAdvertiser] = useState<string | null>("a-client");
      const [seller, setSeller] = useState("");
      const [picked, setPicked] = useState<Parameters<NonNullable<React.ComponentProps<typeof DealOverviewV2>["onSelectAdvertiser"]>>[0]>(null);
      return overview({ ...deal("0", "10"), advertiserId: "a-client" }, {
        selectedAdvertiserId: advertiser, selectedClient: { id: "a-client", displayName: "Ann" },
        pickedAdvertiser: picked,
        onSelectAdvertiser: (next) => { setAdvertiser(next?.id ?? null); setPicked(next); }, sellerMemberId: seller, onSellerMember: setSeller,
      });
    }
    wrap(<Card />);
    fireEvent.click(screen.getByRole("button", { name: /^Client: Ann/ }));
    fireEvent.click(screen.getByRole("button", { name: "Client field" }));
    fireEvent.click(screen.getByRole("button", { name: "Seller field" }));
    fireEvent.click(screen.getByRole("button", { name: "Back to the deal" }));
    expect(screen.getByRole("heading", { level: 3 })).toHaveTextContent("Bob");
    await waitFor(() => expect(screen.getByRole("button", { name: /^Client: Bob/ })).toHaveTextContent("Sam"));
  });

  it("edits client, origin and seller in their own view, keeps rare actions under More", async () => {
    const onAction = vi.fn(async () => undefined);
    const onSave = vi.fn(async () => undefined);
    wrap(overview(deal("0", "10"), { onAction, onSave }));
    expect(screen.getByText("Payments block")).toBeInTheDocument();
    expect(screen.queryByText("Client field")).not.toBeInTheDocument();
    const more = screen.getByText("More actions").closest("details")!;
    expect(more.open).toBe(false);
    for (const text of ["Edit deal", "Delete publications", "Campaign tracking"]) expect(more).toHaveTextContent(text);
    fireEvent.click(screen.getByRole("button", { name: "Delete publications" }));
    expect(onAction).toHaveBeenCalledWith("delete-publications");
    fireEvent.click(screen.getByRole("button", { name: /^Client: Ann/ }));
    expect(screen.getByText("Client field")).toBeInTheDocument();
    expect(screen.getByText("Seller field")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Save changes" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(onSave).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Back to the deal" }));
    expect(screen.getByText("Payments block")).toBeInTheDocument();
  });
});

describe("SellAction", () => {
  it("is the small add button of the page's title row", () => {
    const onClick = vi.fn();
    render(<SellAction onClick={onClick} />);
    const button = screen.getByRole("button", { name: "Sold an ad" });
    expect(button).toHaveClass("nx-add");
    expect(button).not.toHaveClass("w-full");
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalled();
  });
});
