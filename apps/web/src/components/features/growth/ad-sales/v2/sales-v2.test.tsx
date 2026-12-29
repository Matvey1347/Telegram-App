import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TelegramAdSaleListItem } from "@telegram-system/shared";
import { ToastProvider } from "@/providers/toast-provider";
import { SalesListV2 } from "./sales-list-v2";
import { SellAction } from "./sell-action";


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
  onOpenSale: vi.fn(), onDeleteSale: vi.fn(), saleAccess: () => ({ edit: true, pay: true, remove: true }),
};

describe("SalesListV2", () => {
  beforeEach(() => { vi.useFakeTimers({ now: new Date("2026-03-02T08:00:00.000Z"), toFake: ["Date"] }); });
  afterEach(() => { vi.useRealTimers(); });

  it("hides the row menu from a member who only views deals", () => {
    wrap(<SalesListV2 {...listProps} saleAccess={() => ({ edit: false, pay: false, remove: false })} sales={[sale("a", "Ann", "2026-03-02", "0", "10")]} />);
    expect(screen.getByRole("button", { name: "Open deal Ann" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Actions for Ann" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Leads paid" })).toBeNull();
  });

  it("lets a member who deletes only their own deals delete those", () => {
    wrap(<SalesListV2 {...listProps} saleAccess={(item) => ({ edit: false, pay: false, remove: item.id === "own" })}
      sales={[sale("own", "Ann", "2026-03-02", "0", "10"), sale("other", "Bob", "2026-03-02", "0", "10")]} />);
    expect(screen.queryByRole("button", { name: "Actions for Bob" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Actions for Ann" }));
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Delete deal"]);
  });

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
