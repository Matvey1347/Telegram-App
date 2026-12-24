import "@/components/ui/v2/dialog-test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import { transactionsApi, transfersApi } from "@/lib/api";
import { useCreateRequest } from "@/hooks/use-create-request";
import { InternalFinanceOverview } from "../internal-finance-overview";
import styles from "./money.module.css";

vi.mock("@/providers/appearance-provider", () => ({ useAppearance: () => ({ appearance: { design: "v2" } }) }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { primaryCurrency: "USD" } }) }));
vi.mock("@/hooks/use-create-request", () => ({ useCreateRequest: vi.fn() }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/lib/api", () => {
  const page = (items: unknown[]) => async () => ({ items, pagination: { totalItems: items.length, totalPages: 1 } });
  const account = { id: "bank", name: "Bank", balance: 12, currency: "USD", isActive: true };
  const archived = { id: "old", name: "Archived", currency: "USD", isActive: false };
  const transfer = { id: "transfer", fromAccount: archived, toAccount: account, fromAccountId: "old",
    toAccountId: "bank", fromCurrency: "USD", toCurrency: "USD", fromAmount: 100, toAmount: 100,
    date: "2026-01-03", description: "Move funds" };
  const payment = { saleId: "a b", saleTitle: "Sale invoice", kind: "payment", status: "ACTIVE", paidAt: "2026-01-03" };
  const receipts = [payment, { ...payment, saleTitle: "Void invoice", status: "VOIDED" },
    { ...payment, saleTitle: "Refund", kind: "reversal", status: "VOIDED", paidAt: "2026-01-01" },
    { ...payment, saleTitle: "Mismatch", paidAt: "2026-01-02" }];
  const categories = ["income", "expense"].map(type => ({ id: type, type, name: type, isSystem: false }));
  const operations = categories.map(({ type }) => ({
    id: type, accountId: archived.id, account: archived, type, categoryId: type, category: type,
    description: "Manual " + type, amount: 27, currency: "USD", date: "2026-01-03",
  }));
  return {
    iconsApi: { upload: vi.fn(), createCustom: vi.fn(), createTemporaryImage: vi.fn() },
    telegramChannelsApi: { select: async () => [] }, workspaceMembersApi: { select: async () => [] },
    withQuietApiFeedback: (action: () => Promise<unknown>) => action(),
    accountsApi: { listPage: page([account]), balances: async () => [account], list: async () => [account] },
    transactionCategoriesApi: { listAll: async () => categories },
    transfersApi: { listPage: page([transfer]), update: vi.fn(), remove: vi.fn() }, currenciesApi: { getSettings: vi.fn() },
    transactionsApi: { update: vi.fn(), remove: vi.fn(), listPage: vi.fn(page([...operations, ...receipts.map(adSalePayment => ({
      id: adSalePayment.saleTitle, account, type: adSalePayment.kind === "reversal" ? "expense" : "income",
      amount: 12, currency: "USD", date: "2026-01-03", adSalePayment,
    }))])) },
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

function openMoney(hash = "accounts") {
  window.history.replaceState(null, "", "/finance#" + hash);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  render(<QueryClientProvider client={new QueryClient()}><InternalFinanceOverview /></QueryClientProvider>);
}

it("opens one switchable window for the menu's Finance and the single window for an old expense link", async () => {
  openMoney();
  const [kinds, open] = vi.mocked(useCreateRequest).mock.lastCall!;
  expect(kinds).toEqual(["finance", "expense", "income", "transfer"]);
  act(() => open("finance", null));
  const window = within(await screen.findByRole("dialog", { name: "Finance" }));
  expect(window.getByRole("button", { name: "Record expense" })).toBeInTheDocument();
  fireEvent.click(window.getByRole("button", { name: "Transfer" }));
  expect(await screen.findByRole("heading", { name: "How much to transfer?" })).toBeInTheDocument();
  act(() => open("expense", null));
  expect(await screen.findByRole("dialog", { name: "Expense" })).toBeInTheDocument();
  expect(screen.queryByRole("group", { name: "What to record" })).not.toBeInTheDocument();
});

it("opens account operations, links to the sale and offers all three recording paths", async () => {
  openMoney();
  expect(screen.getByRole("link", { name: "Analytics" })).toHaveAttribute("href", "/analytics");
  fireEvent.click(await screen.findByText("Bank"));
  await waitFor(() => expect(transactionsApi.listPage).toHaveBeenCalledWith(expect.objectContaining({ accountId: "bank" })));
  expect(await screen.findByRole("link", { name: /Sale invoice/ })).toHaveAttribute("href", "/ad-sales/sales?saleId=a+b");
  expect(screen.getByRole("link", { name: /Void invoice/ })).toHaveTextContent("Voided payment");
  expect(screen.getByRole("link", { name: /Refund/ })).toHaveTextContent("Payment reversal");
  expect(screen.getByRole("link", { name: /Mismatch/ })).toHaveTextContent("Requires review");
  expect(screen.getAllByText(/Requires review/)).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Record money" }));
  for (const name of ["Income", "Expense", "Transfer between accounts"]) {
    expect(within(screen.getByRole("dialog")).getByRole("button", { name })).toBeVisible();
  }
});

it("edits both sides of a matching transfer and deletes it from the transfers list", async () => {
  openMoney("transfers");
  fireEvent.click(await screen.findByText(/Archived → Bank/));
  const amount = await screen.findByRole("spinbutton", { name: "Amount" });
  expect(screen.getAllByRole("button", { name: /^Archived$/ })).toHaveLength(2);
  fireEvent.change(amount, { target: { value: "150" } });
  expect(screen.getByRole("spinbutton", { name: "Received" })).toHaveValue(150);
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(transfersApi.update).toHaveBeenCalledWith("transfer",
    expect.objectContaining({ fromAmount: 150, toAmount: 150, fromAccountId: "old", toAccountId: "bank" })));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Actions for Move funds" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
  await waitFor(() => expect(transfersApi.remove).toHaveBeenCalledWith("transfer"));
});

it.each(["income", "expense"])("edits and deletes manual %s from the operation detail", async type => {
  openMoney("transactions");
  const open = async () => fireEvent.click(await screen.findByText("Manual " + type));
  await open();
  fireEvent.click(screen.getByRole("button", { name: /^Edit/ }));
  const amount = await screen.findByRole("spinbutton", { name: "Amount" });
  expect(screen.getByRole("button", { name: "Archived" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.change(amount, { target: { value: "30" } });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(transactionsApi.update).toHaveBeenCalledWith(type,
    expect.objectContaining({ type, amount: 30, accountId: "old" })));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await open();
  fireEvent.click(await screen.findByRole("button", { name: "Delete operation" }));
  await waitFor(() => expect(transactionsApi.remove).toHaveBeenCalledWith(type));
});

it("opens the calendar from any point of the period control", async () => {
  openMoney("transactions");
  expect((await screen.findByText(/^Received/)).textContent).toMatch(/^Received \S+ \$, spent \S+ \$$/);
  fireEvent.click(screen.getByRole("button", { name: "More" }));
  const button = within(screen.getByRole("dialog", { name: "Operations" })).getByRole("button", { name: "Select From" });
  // The styles are not loaded here, so the size comes from the rule of the class the button really has.
  expect(styles.dateButton).toBeTruthy();
  expect(button).toHaveClass(styles.dateButton);
  const css = readFileSync(resolve(__dirname, "money.module.css"), "utf8");
  const rule = (name: string) => css.match(new RegExp(`${name} \\{([^}]*)\\}`))![1];
  expect(Number(rule("\\.dateButton").match(/min-height: (\d+)px/)?.[1])).toBeGreaterThanOrEqual(44);
  // The name lies over the button without taking its presses, and nothing else around it has a size of its own.
  expect(rule("\\.date > span")).toContain("pointer-events: none");
  expect(rule("\\.date")).not.toMatch(/padding|height/);
  fireEvent.click(button);
  expect(screen.getByRole("dialog", { name: "Select start date" })).toBeInTheDocument();
});

it("filters operations from the window and clears each choice by its own chip", async () => {
  openMoney("transactions");
  await screen.findByText("Manual income");
  fireEvent.click(screen.getByRole("button", { name: "More" }));
  const window = screen.getByRole("dialog", { name: "Operations" });
  fireEvent.click(within(window).getByRole("button", { name: "Expenses" }));
  fireEvent.click(await within(window).findByRole("button", { name: "Bank" }));
  // A category of the other type cannot be combined with the chosen one.
  expect(within(window).queryByRole("button", { name: "income" })).toBeNull();
  fireEvent.click(within(window).getByRole("button", { name: "expense" }));
  await waitFor(() => expect(transactionsApi.listPage).toHaveBeenLastCalledWith(
    expect.objectContaining({ type: "expense", accountId: "bank", categoryId: "expense" })));
  fireEvent.click(within(window).getByRole("button", { name: "Close" }));
  for (const name of ["Bank", "expenses only", "expense"])
    fireEvent.click(screen.getByRole("button", { name: "Remove filter: " + name }));
  await waitFor(() => expect(vi.mocked(transactionsApi.listPage).mock.lastCall?.[0]).not.toHaveProperty("type"));
  expect(screen.queryByRole("button", { name: /Remove filter/ })).toBeNull();
});

it("opens the other lists of Money from its window", async () => {
  openMoney();
  fireEvent.click(screen.getByRole("button", { name: "More" }));
  fireEvent.click(within(screen.getByRole("dialog", { name: "Money" })).getByRole("button", { name: "Categories" }));
  expect(window.location.hash).toBe("#categories");
  expect(await screen.findByRole("heading", { name: "Categories" })).toBeVisible();
});
