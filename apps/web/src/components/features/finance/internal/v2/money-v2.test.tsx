import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MoneyV2 } from "./money-v2";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
const push = vi.fn();
const api = vi.hoisted(() => ({
  accounts: vi.fn(),
  transactions: vi.fn(),
  transfers: vi.fn(),
}));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { primaryCurrency: "USD", timezone: "UTC" } }) }));
vi.mock("@/providers/finance-display-provider", () => ({
  useFinanceDisplay: () => ({ currency: "USD" }),
  useFinanceValuationCurrency: () => "USD",
}));
vi.mock("@/components/ui/display-money-amount", () => ({
  DisplayMoneyAmount: ({ money }: { money: { amount: string } }) => <span>{money.amount}</span>,
  DisplayMoneyAmounts: ({ amounts }: { amounts: Array<{ amount: string }> }) => <span>{amounts.map((a) => a.amount).join(" ")}</span>,
}));
vi.mock("../use-finance-editors", () => ({
  useFinanceEditors: () => ({
    dialogs: null,
    setEditor,
    setDeleting,
    archiveAccount: { mutate: vi.fn() },
    restoreAccount: { mutate: vi.fn() },
    categoryList: { data: [] },
    allAccounts: { data: [] },
  }),
}));
vi.mock("@/lib/api", () => ({
  accountsApi: { listPage: api.accounts, balances: vi.fn(async () => [{ currency: "USD", balance: 700 }]) },
  transactionsApi: { listPage: api.transactions },
  transfersApi: { listPage: api.transfers },
}));
const setEditor = vi.fn();
const setDeleting = vi.fn();

const page = (items: unknown[]) => ({ items, pagination: { hasNextPage: false } });
const card = { id: "a1", name: "Card", currency: "USD", balance: 700, isActive: true, displayBalance: { amount: "700", currency: "USD" } };
const sale = {
  id: "t1", type: "income", amount: 50, currency: "USD", date: "2026-01-02T00:00:00.000Z", description: "Ad sale", category: "advertising",
  account: card, adSalePayment: { saleId: "sale-7", saleTitle: "Deal", kind: "payment", status: "ACTIVE" },
};
const rent = { id: "t2", type: "expense", amount: 20, currency: "USD", date: "2026-01-01T00:00:00.000Z", description: "Rent", category: "rent", account: card };

function show(node: ReactNode = <MoneyV2 />) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

beforeEach(() => {
  setEditor.mockReset();
  setDeleting.mockReset();
  api.accounts.mockReset().mockImplementation(async ({ scope }) => page(scope === "archived" ? [] : [card]));
  api.transactions.mockReset().mockResolvedValue(page([sale, rent]));
  api.transfers.mockReset().mockResolvedValue(page([]));
  // jsdom has no dialog methods.
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
});

describe("v2 Money", () => {
  it("shows the total and account balances from the classic endpoints", async () => {
    show();
    expect(await screen.findByRole("button", { name: /Card.*700/ })).toBeInTheDocument();
    expect(await screen.findByRole("status", { name: "On all accounts" })).toHaveTextContent("700");
    expect(api.accounts).toHaveBeenCalledWith(expect.objectContaining({ scope: "all", displayCurrency: "USD" }));
  });

  it("leaves Analytics to its own page", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Analytics" }));
    expect(push).toHaveBeenCalledWith("/analytics");
  });

  it("loads every account, not just the first hundred", async () => {
    const second = { ...card, id: "a2", name: "Cash" };
    api.accounts.mockImplementation(async ({ scope, page: number }) =>
      scope === "archived" ? page([]) : number === 1 ? { items: [card], pagination: { hasNextPage: true } } : page([second]));
    show();
    expect(await screen.findByRole("button", { name: /Cash.*700/ })).toBeInTheDocument();
  });

  it("drops the category filter for transfers and says when it leaves them out", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Operations" }));
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Search and filters" }));
    expect(screen.getByRole("button", { name: "Category" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Transfers" }));
    expect(screen.queryByRole("button", { name: "Category" })).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Search" })).toBeInTheDocument();
  });

  it("searches transfers too, on every page, by description and account names", async () => {
    const move = (id: string, description: string, to: string) => ({
      id, description, date: "2026-01-03T00:00:00.000Z", toAmount: 5, toCurrency: "USD", fromAccount: card, toAccount: { ...card, name: to },
    });
    api.transfers.mockImplementation(async ({ page: number }) =>
      number === 1 ? { items: [move("x1", "weekly", "Cash")], pagination: { hasNextPage: true } } : page([move("x2", "old", "Savings")]));
    api.transactions.mockResolvedValue(page([]));
    show();
    fireEvent.click(screen.getByRole("button", { name: "Operations" }));
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Search and filters" }));
    fireEvent.click(screen.getByRole("button", { name: "Transfers" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Search" }), { target: { value: "SAVINGS" } });
    expect(await screen.findByRole("button", { name: /Card → Savings/ })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("button", { name: /Card → Cash/ })).not.toBeInTheDocument());
  });

  it("treats a search of spaces as no filter", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Operations" }));
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Search and filters" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Search" }), { target: { value: "   " } });
    expect(screen.queryByRole("button", { name: "Filtered" })).not.toBeInTheDocument();
    expect(screen.queryByText(/they are hidden/)).not.toBeInTheDocument();
  });

  it("records income, expense and transfer in the existing forms", async () => {
    show();
    for (const [name, target] of [
      ["Income", { kind: "transaction", type: "income" }],
      ["Expense", { kind: "transaction", type: "expense" }],
      ["Transfer between accounts", { kind: "transfer" }],
    ] as const) {
      fireEvent.click(screen.getByRole("button", { name: "Record money" }));
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name }));
      expect(setEditor).toHaveBeenLastCalledWith(target);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    }
  });

  it("opens the deal of a sale operation and edits or deletes an ordinary one", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: /Card.*700/ }));
    expect(await screen.findByRole("link", { name: /Ad sale/ })).toHaveAttribute("href", "/ad-sales/sales?saleId=sale-7");
    await waitFor(() => expect(api.transactions).toHaveBeenLastCalledWith(expect.objectContaining({ accountId: "a1" })));
    fireEvent.click(screen.getByRole("button", { name: /Rent/ }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" }));
    expect(setDeleting).toHaveBeenCalledWith({ kind: "transaction", item: rent });
    fireEvent.click(screen.getByRole("button", { name: /Rent/ }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Edit" }));
    expect(setEditor).toHaveBeenLastCalledWith({ kind: "transaction", item: rent });
  });
});
