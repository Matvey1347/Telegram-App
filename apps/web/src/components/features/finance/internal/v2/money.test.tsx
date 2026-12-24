import "@/components/ui/v2/dialog-test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import { transactionsApi, transfersApi } from "@/lib/api";
import { InternalFinanceOverview } from "../internal-finance-overview";

const session = vi.hoisted(() => ({ design: "v2", access: { isOwner: true, permissionKeys: [] as string[] } }));
vi.mock("@/providers/appearance-provider", () => ({ useAppearance: () => ({ appearance: { design: session.design } }) }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { primaryCurrency: "USD", access: session.access } }) }));
vi.mock("@/hooks/use-create-request", () => ({ useCreateRequest: vi.fn() }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/lib/api", () => {
  const page = (items: unknown[]) => async () => ({ items, pagination: { totalItems: items.length, totalPages: 1 } });
  const account = { id: "bank", name: "Bank", balance: 12, currency: "USD", isActive: true };
  const archived = { id: "old", name: "Archived", currency: "USD", isActive: false };
  const transfer = { id: "transfer", fromAccount: archived, toAccount: account, fromAccountId: "old",
    toAccountId: "bank", fromCurrency: "USD", toCurrency: "USD", fromAmount: 100, toAmount: 100,
    date: "2026-01-03", description: "Move funds" };
  const payment = { saleId: "a b", saleTitle: "Sale invoice", kind: "payment", status: "ACTIVE", paidAt: "2026-01-03",
    allocations: [] };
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
  session.design = "v2";
  session.access = { isOwner: true, permissionKeys: [] };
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
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  const amount = await screen.findByRole("spinbutton", { name: "Amount" });
  expect(screen.getByRole("button", { name: "Archived" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.change(amount, { target: { value: "30" } });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(transactionsApi.update).toHaveBeenCalledWith(type,
    expect.objectContaining({ type, amount: 30, accountId: "old" })));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await open();
  fireEvent.click(screen.getByRole("button", { name: "Delete operation" }));
  await waitFor(() => expect(transactionsApi.remove).toHaveBeenCalledWith(type));
});

const investor = () => { session.access = { isOwner: false, permissionKeys: ["finance.view"] }; };

it("shows a view-only member balances and operations without any money action", async () => {
  investor();
  openMoney();
  fireEvent.click(await screen.findByText("Bank"));
  expect(screen.queryByRole("button", { name: "Record money" })).not.toBeInTheDocument();
  fireEvent.click(await screen.findByText("Manual income"));
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /^Edit$|Delete operation|Payment details/ })).not.toBeInTheDocument();
});

it.each(["transfers", "manage", "categories"])("shows a view-only member no actions in %s", async hash => {
  investor();
  openMoney(hash);
  await screen.findAllByText(hash === "transfers" ? /Archived → Bank/ : hash === "manage" ? "Bank" : "expense");
  expect(screen.queryByRole("button", { name: /Actions for|^New |Record money/ })).not.toBeInTheDocument();
  if (hash === "transfers") {
    fireEvent.click(screen.getByText(/Archived → Bank/));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  }
});

it("shows a view-only member no write actions on the classic finance page", async () => {
  investor();
  session.design = "classic";
  openMoney();
  await screen.findByText("Manual income");
  expect(screen.queryByRole("button", { name: /Actions for|Create|Edit transaction|View transaction details/ })).not.toBeInTheDocument();
});

it("keeps the classic actions for a member who may write", async () => {
  session.design = "classic";
  openMoney();
  await screen.findByText("Manual income");
  expect(screen.getAllByRole("button", { name: /Create/ })).toHaveLength(4);
  expect(screen.getAllByRole("button", { name: /Actions for/ }).length).toBeGreaterThan(0);
});
