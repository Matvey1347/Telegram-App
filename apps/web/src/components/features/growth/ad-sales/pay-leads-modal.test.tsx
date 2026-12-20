// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PayLeadsModal } from "./pay-leads-modal";

const api = vi.hoisted(() => ({
  listSalesPage: vi.fn(),
  payLeads: vi.fn(),
}));
vi.mock("@/lib/api", () => ({
  telegramAdSalesApi: api,
  apiErrorMessage: String,
  withQuietApiFeedback: (c: unknown) => c,
}));
vi.mock("@/lib/features/growth/telegram-ad-sales-query", () => ({
  invalidateTelegramAdSalesDerivedQueries: vi.fn(),
}));
vi.mock("./ad-sales-sales-tab", () => ({
  adSaleClientLabel: (sale: { advertiserName: string }) => sale.advertiserName,
}));
vi.mock("@/hooks/use-modal-action", () => ({
  useModalAction: () => ({
    pending: false,
    run: async (fn: () => Promise<void>) => {
      await fn();
      return { status: "success" };
    },
  }),
}));

const accounts = [
  { id: "acc", name: "Main", currency: "EUR", isActive: true },
] as never;

describe("PayLeadsModal", () => {
  beforeEach(() => localStorage.clear());

  it("loads every page of unpaid lead deals", async () => {
    api.listSalesPage
      .mockResolvedValueOnce({
        items: [{ id: "s1", advertiserName: "Ann", settlementCurrency: "EUR" }],
        pagination: { hasNextPage: true },
      })
      .mockResolvedValueOnce({
        items: [{ id: "s3", advertiserName: "Cid", settlementCurrency: "EUR" }],
        pagination: { hasNextPage: false },
      });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PayLeadsModal accounts={accounts} onClose={vi.fn()} />
      </QueryClientProvider>,
    );
    await screen.findByText("Cid");
    expect(screen.getByText("Ann")).toBeTruthy();
    expect(api.listSalesPage.mock.calls[1][0]).toMatchObject({ page: 2 });
  });

  it("keeps unfinished input as a local draft after closing", async () => {
    localStorage.clear();
    api.listSalesPage.mockReset();
    api.listSalesPage.mockResolvedValue({
      items: [],
      pagination: { hasNextPage: false },
    });
    const view = () => (
      <QueryClientProvider client={new QueryClient()}>
        <PayLeadsModal accounts={accounts} onClose={vi.fn()} />
      </QueryClientProvider>
    );
    const first = render(view());
    fireEvent.change(screen.getByLabelText("Price per lead"), {
      target: { value: "7" },
    });
    await waitFor(() => expect(localStorage.length).toBeGreaterThan(0));
    first.unmount();
    render(view());
    await screen.findByText("Unfinished leads payment");
    expect(screen.queryByLabelText("Price per lead")).toBeNull();
  });

  it("shows only same-currency deals, a live total, and posts one payment", async () => {
    api.listSalesPage.mockReset();
    api.listSalesPage.mockResolvedValue({
      items: [
        { id: "s1", advertiserName: "Ann", settlementCurrency: "EUR" },
        { id: "s2", advertiserName: "Bob", settlementCurrency: "USD" },
      ],
    });
    const onClose = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PayLeadsModal accounts={accounts} onClose={onClose} />
      </QueryClientProvider>,
    );
    await screen.findByText("Ann");
    expect(screen.queryByText("Bob")).toBeNull();
    fireEvent.change(screen.getByLabelText("Price per lead"), {
      target: { value: "2.5" },
    });
    fireEvent.change(screen.getByLabelText("Leads: Ann"), {
      target: { value: "4" },
    });
    expect(screen.getByTestId("pay-leads-total").textContent).toContain(
      "10.00 EUR",
    );
    fireEvent.click(screen.getByText("Record payment"));
    await waitFor(() => expect(api.payLeads).toHaveBeenCalledTimes(1));
    expect(api.payLeads.mock.calls[0][0]).toMatchObject({
      accountId: "acc",
      currency: "EUR",
      unitPrice: 2.5,
      sales: [{ saleId: "s1", count: 4 }],
    });
    expect(onClose).toHaveBeenCalled();
  });
});
