import "@/components/ui/v2/dialog-test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import { accountsApi, transactionsApi, transfersApi } from "@/lib/api";
import { InternalFinanceOverview } from "../internal-finance-overview";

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
    getDashboardSummary: async () => ({ primaryCurrency: "USD", advertisingRevenueForPeriod: 100, cashFlowForPeriod: { expenses: 150 } }),
    accountsApi: { listPage: vi.fn(page([account])), update: vi.fn(), balances: async () => [account], list: async () => [account] },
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
  const open = async () => fireEvent.click(await screen.findByRole("button", { name: /Archived → Bank/ }));
  await open();
  fireEvent.click(screen.getByRole("button", { name: /^Edit/ }));
  const amount = await screen.findByRole("spinbutton", { name: "Amount" });
  expect(screen.getAllByRole("button", { name: /^Archived$/ })).toHaveLength(2);
  fireEvent.change(amount, { target: { value: "150" } });
  expect(screen.getByRole("spinbutton", { name: "Received" })).toHaveValue(150);
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(transfersApi.update).toHaveBeenCalledWith("transfer",
    expect.objectContaining({ fromAmount: 150, toAmount: 150, fromAccountId: "old", toAccountId: "bank" })));
  await waitFor(() => expect(screen.queryByRole("spinbutton")).toBeNull());
  await open();
  fireEvent.click(screen.getByRole("button", { name: "Delete transfer" }));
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

it("opens the other lists over the current tab and returns to it", async () => {
  openMoney("transactions");
  fireEvent.click(screen.getByRole("button", { name: "More" }));
  fireEvent.click(within(screen.getByRole("dialog", { name: "Operations" })).getByRole("button", { name: "Categories" }));
  const list = await screen.findByRole("dialog", { name: "Categories" });
  expect(window.location.hash).toBe("#transactions/categories");
  // Both kinds at once, each with its own way to add one.
  expect(await within(within(list).getByRole("region", { name: "Income" })).findByRole("button", { name: /income$/ })).toBeVisible();
  expect(within(list).getByRole("region", { name: "Expenses" })).toHaveTextContent("+ Expense category");
  fireEvent.click(within(list).getByRole("button", { name: "Close" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(window.location.hash).toBe("#transactions");
});

it("archives an account and opens its operations from the totals window", async () => {
  openMoney("manage");
  const list = await screen.findByRole("dialog", { name: "Accounts and totals" });
  fireEvent.click(await within(list).findByRole("button", { name: /Bank/ }));
  fireEvent.click(screen.getByRole("button", { name: "Archive" }));
  await waitFor(() => expect(accountsApi.update).toHaveBeenCalledWith("bank", { isActive: false }));
  fireEvent.click(within(list).getByRole("button", { name: "Archived" }));
  await waitFor(() => expect(accountsApi.listPage).toHaveBeenLastCalledWith(expect.objectContaining({ scope: "archived" })));
  fireEvent.click(await within(list).findByRole("button", { name: /Bank/ }));
  expect(screen.getByRole("button", { name: "Restore from archive" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: /^Account operations/ }));
  expect(await screen.findByRole("button", { name: "Remove filter: Bank" })).toBeVisible();
  expect(window.location.hash).toBe("#transactions");
});

it("explains the result with the same month figures as Overview", async () => {
  openMoney("result");
  const how = await screen.findByRole("dialog", { name: "How the result is counted" });
  await waitFor(() => expect(how).toHaveTextContent("Result−50 $"));
  expect(how).toHaveTextContent("All expenses−150 $");
});
