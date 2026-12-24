import "@/components/ui/v2/dialog-test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import { transactionsApi } from "@/lib/api";
import { InternalFinanceOverview } from "../internal-finance-overview";

vi.mock("@/providers/appearance-provider", () => ({ useAppearance: () => ({ appearance: { design: "v2" } }) }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ workspace: { primaryCurrency: "USD" } }) }));
vi.mock("@/hooks/use-create-request", () => ({ useCreateRequest: vi.fn() }));
vi.mock("@/providers/toast-provider", () => ({ useAppToast: () => ({ pushToast: vi.fn() }) }));
vi.mock("@/lib/api", () => {
  const page = (items: unknown[]) => async () => ({ items, pagination: { totalItems: items.length, totalPages: 1 } });
  const account = { id: "bank", name: "Bank", balance: 12, currency: "USD", isActive: true };
  const payment = { saleId: "a b", saleTitle: "Sale invoice", kind: "payment", status: "ACTIVE", paidAt: "2026-01-03" };
  const receipts = [payment, { ...payment, saleTitle: "Void invoice", status: "VOIDED" },
    { ...payment, saleTitle: "Refund", kind: "reversal", status: "VOIDED", paidAt: "2026-01-01" },
    { ...payment, saleTitle: "Mismatch", paidAt: "2026-01-02" }];
  return {
    accountsApi: { listPage: page([account]), balances: async () => [account], list: async () => [account] },
    transactionCategoriesApi: { listAll: async () => [] }, transfersApi: { listPage: page([]) }, currenciesApi: { getSettings: vi.fn() },
    transactionsApi: { listPage: vi.fn(page(receipts.map(adSalePayment => ({
      id: adSalePayment.saleTitle, account, type: adSalePayment.kind === "reversal" ? "expense" : "income",
      amount: 12, currency: "USD", date: "2026-01-03", adSalePayment,
    })))) },
  };
});

it("opens account operations, links to the sale and offers all three recording paths", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  render(<QueryClientProvider client={new QueryClient()}><InternalFinanceOverview /></QueryClientProvider>);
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
  vi.unstubAllGlobals();
});
