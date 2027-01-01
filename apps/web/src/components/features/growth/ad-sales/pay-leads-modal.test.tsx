// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithI18n as render } from "@/test/render-with-i18n";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { I18nProvider } from "@/providers/i18n-provider";
import { PayLeadsModal } from "./pay-leads-modal";
import { invalidateCrmPurchasesForSales } from "@/lib/features/growth/telegram-ad-sales-query";

const api = vi.hoisted(() => ({
  listSalesPage: vi.fn(),
  accounts: vi.fn(),
  payLeads: vi.fn(),
}));
vi.mock("@/lib/api", () => ({
  telegramAdSalesApi: api,
  accountsApi: { list: api.accounts },
  apiErrorMessage: String,
  withQuietApiFeedback: (c: unknown) => c,
}));
vi.mock("@/lib/features/growth/telegram-ad-sales-query", () => ({
  invalidateTelegramAdSalesDerivedQueries: vi.fn(),
  invalidateCrmPurchasesForSales: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("./ad-sales-sales-tab", () => ({
  adSaleClientLabel: (sale: { advertiserName: string }) => sale.advertiserName,
}));
vi.mock("@/hooks/use-modal-action", () => ({
  useModalAction: () => ({
    pending: false,
    run: async (fn: () => Promise<void>) => {
      try {
        await fn();
        return { status: "success" };
      } catch (error) {
        return { status: "error", error };
      }
    },
  }),
}));

const accounts = [
  { id: "acc", name: "Main", currency: "EUR", isActive: true },
];

describe("PayLeadsModal", () => {
  beforeEach(() => {
    localStorage.clear();
    api.accounts.mockResolvedValue(accounts);
    api.payLeads.mockClear();
  });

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
        <PayLeadsModal channels={[]} onClose={vi.fn()} />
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
        <PayLeadsModal channels={[]} onClose={vi.fn()} />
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
        <PayLeadsModal channels={[]} onClose={onClose} />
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
      "10 EUR",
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
    expect(invalidateCrmPurchasesForSales).toHaveBeenCalledWith(expect.anything(), ["s1"], undefined);
  });

  it("prefills the remembered price of the chosen unpaid deal", async () => {
    api.listSalesPage.mockReset();
    api.listSalesPage.mockResolvedValue({ items: [{ id: "s1", advertiserName: "Ann", settlementCurrency: "EUR", leadUnitPrice: "6.5" }] });
    render(<QueryClientProvider client={new QueryClient()}><PayLeadsModal channels={[]} onClose={vi.fn()} /></QueryClientProvider>);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Ann" }));
    expect(screen.getByLabelText("Price per lead")).toHaveValue("6.5");
    fireEvent.change(screen.getByLabelText("Price per lead"), { target: { value: "6.57" } });
    fireEvent.change(screen.getByLabelText("Leads: Ann"), { target: { value: "3" } });
    fireEvent.click(screen.getByText("Record payment"));
    await waitFor(() => expect(api.payLeads).toHaveBeenCalledOnce());
    expect(api.payLeads.mock.calls[0][0]).toMatchObject({ unitPrice: 6.57, sales: [{ saleId: "s1", count: 3 }] });
  });

  it("recalculates the automatic price when changing accounts, but keeps a manually entered price", async () => {
    api.accounts.mockResolvedValue([...accounts, { id: "usd", name: "Dollars", currency: "USD", isActive: true }]);
    api.listSalesPage.mockResolvedValue({ items: [
      { id: "s1", advertiserName: "Ann", settlementCurrency: "EUR", leadUnitPrice: "6.5" },
      { id: "s2", advertiserName: "Bob", settlementCurrency: "USD", leadUnitPrice: "8" },
    ] });
    render(<QueryClientProvider client={new QueryClient()}><PayLeadsModal channels={[]} onClose={vi.fn()} /></QueryClientProvider>);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Ann" }));
    fireEvent.click(screen.getByRole("button", { name: "Account" }));
    fireEvent.click(screen.getByText("Dollars (USD)"));
    fireEvent.click(await screen.findByRole("checkbox", { name: "Bob" }));
    expect(screen.getByLabelText("Price per lead")).toHaveValue("8");
    fireEvent.click(screen.getByRole("button", { name: "Account" }));
    fireEvent.click(screen.getByText("Main (EUR)"));
    expect(screen.getByLabelText("Price per lead")).toHaveValue("6.5");
    fireEvent.change(screen.getByLabelText("Price per lead"), { target: { value: "9" } });
    fireEvent.click(screen.getByRole("button", { name: "Account" }));
    fireEvent.click(screen.getByText("Dollars (USD)"));
    expect(screen.getByLabelText("Price per lead")).toHaveValue("9");
  });

  it("replaces an automatic price after restoring a payment draft and choosing another deal", async () => {
    api.listSalesPage.mockReset();
    api.listSalesPage.mockResolvedValue({ items: [
      { id: "s1", advertiserName: "Ann", settlementCurrency: "EUR", leadUnitPrice: "6.5" },
      { id: "s2", advertiserName: "Bob", settlementCurrency: "EUR", leadUnitPrice: "8" },
    ] });
    const view = () => <QueryClientProvider client={new QueryClient()}><PayLeadsModal channels={[]} onClose={vi.fn()} /></QueryClientProvider>;
    const first = render(view());
    fireEvent.click(await screen.findByRole("checkbox", { name: "Ann" }));
    expect(screen.getByLabelText("Price per lead")).toHaveValue("6.5");
    await waitFor(() => expect(localStorage.length).toBeGreaterThan(0));
    first.unmount();
    render(view());
    fireEvent.click(await screen.findByRole("button", { name: /Continue draft/ }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "Ann" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Bob" }));
    expect(screen.getByLabelText("Price per lead")).toHaveValue("8");
  });

  it("loads accounts on first open and pays two checked deals in Russian", async () => {
    api.listSalesPage.mockResolvedValue({
      items: ["Ann", "Bob", "Cid"].map(id => ({
        id, advertiserName: id, settlementCurrency: "EUR",
      })),
    });
    render(
      <I18nProvider initialLocale="ru">
        <QueryClientProvider client={new QueryClient()}>
          <PayLeadsModal channels={[]} onClose={vi.fn()} />
        </QueryClientProvider>
      </I18nProvider>,
    );
    expect(await screen.findByText("Main (EUR)")).toBeTruthy();
    expect(api.accounts).toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Цена за заявку"), { target: { value: "1,25" } });
    for (const [name, value] of [["Ann", "2"], ["Bob", "3"]]) {
      fireEvent.click(await screen.findByRole("checkbox", { name }));
      fireEvent.change(screen.getByLabelText(`Заявки: ${name}`), { target: { value } });
    }
    fireEvent.click(screen.getByRole("checkbox", { name: "Cid" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Cid" }));
    expect(screen.getByTestId("pay-leads-total").textContent).toContain("6.25 EUR");
    fireEvent.click(screen.getByText("Записать оплату"));
    await waitFor(() => expect(api.payLeads).toHaveBeenCalledWith(expect.objectContaining({
      accountId: "acc", unitPrice: 1.25, currency: "EUR",
      sales: [{ saleId: "Ann", count: 2 }, { saleId: "Bob", count: 3 }],
    })));
  });

  it("uses shared controls only: searchable account select, no native datetime input", async () => {
    api.listSalesPage.mockResolvedValue({ items: [], pagination: { hasNextPage: false } });
    const view = render(
      <QueryClientProvider client={new QueryClient()}>
        <PayLeadsModal channels={[]} onClose={vi.fn()} />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("button", { name: "Account" })).toBeTruthy();
    expect(document.querySelector('input[type="datetime-local"]')).toBeNull();
    expect(document.querySelector("select")).toBeNull();
    expect(await screen.findByText("Price per lead, EUR")).toBeTruthy();
    view.unmount();
  });

  it("pays with the payment date cleared: the payment is recorded as now", async () => {
    api.listSalesPage.mockResolvedValue({
      items: [{ id: "s1", advertiserName: "Ann", settlementCurrency: "EUR" }],
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PayLeadsModal channels={[]} onClose={vi.fn()} />
      </QueryClientProvider>,
    );
    await screen.findByText("Ann");
    fireEvent.change(screen.getByLabelText("Price per lead"), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText("Leads: Ann"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Select Payment date" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    const before = Date.now();
    fireEvent.click(screen.getByText("Record payment"));
    await waitFor(() => expect(api.payLeads).toHaveBeenCalledTimes(1));
    const paidAt = Date.parse(api.payLeads.mock.calls[0][0].paidAt);
    expect(paidAt).toBeGreaterThanOrEqual(before - 1000);
    expect(paidAt).toBeLessThanOrEqual(Date.now() + 1000);
  });

  it("blocks recording when a typed payment time is invalid", async () => {
    api.listSalesPage.mockResolvedValue({
      items: [{ id: "s1", advertiserName: "Ann", settlementCurrency: "EUR" }],
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PayLeadsModal channels={[]} onClose={vi.fn()} />
      </QueryClientProvider>,
    );
    await screen.findByText("Ann");
    fireEvent.change(screen.getByLabelText("Price per lead"), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText("Leads: Ann"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Time"), { target: { value: "99:99" } });
    expect(screen.getByText("Enter time as HH:MM")).toBeTruthy();
    expect((screen.getByText("Record payment").closest("button") as HTMLButtonElement).disabled).toBe(true);
  });

  it("offers an already paid deal for a further payment and tops it up", async () => {
    api.listSalesPage.mockReset();
    api.listSalesPage.mockResolvedValue({
      items: [
        { id: "paid", advertiserName: "Pia", settlementCurrency: "EUR", totalPaidAmount: "10" },
        { id: "new", advertiserName: "Nick", settlementCurrency: "EUR", totalPaidAmount: "0" },
      ],
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PayLeadsModal channels={[]} onClose={vi.fn()} />
      </QueryClientProvider>,
    );
    await screen.findByText("Nick");
    expect(api.listSalesPage.mock.calls[0][0]).toMatchObject({ payableLeads: "true" });
    expect(api.listSalesPage.mock.calls[0][0]).not.toHaveProperty("unpaidLeads");
    expect(screen.getAllByText("Paid before")).toHaveLength(1);
    fireEvent.change(screen.getByLabelText("Price per lead"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Leads: Pia"), { target: { value: "5" } });
    fireEvent.click(screen.getByText("Record payment"));
    await waitFor(() => expect(api.payLeads).toHaveBeenCalledTimes(1));
    expect(api.payLeads.mock.calls[0][0]).toMatchObject({ sales: [{ saleId: "paid", count: 5 }] });
  });

  it("sends one idempotency key per attempt: a repeated submit reuses it, an edited form gets a new one", async () => {
    api.listSalesPage.mockReset();
    api.listSalesPage.mockResolvedValue({
      items: [{ id: "s1", advertiserName: "Ann", settlementCurrency: "EUR", totalPaidAmount: "0" }],
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PayLeadsModal channels={[]} onClose={vi.fn()} />
      </QueryClientProvider>,
    );
    await screen.findByText("Ann");
    fireEvent.change(screen.getByLabelText("Price per lead"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Leads: Ann"), { target: { value: "3" } });
    fireEvent.click(screen.getByText("Record payment"));
    await waitFor(() => expect(api.payLeads).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByText("Record payment"));
    await waitFor(() => expect(api.payLeads).toHaveBeenCalledTimes(2));
    const [first, repeat] = api.payLeads.mock.calls.map((call) => call[0].idempotencyKey);
    expect(first).toBeTruthy();
    expect(repeat).toBe(first);
    fireEvent.change(screen.getByLabelText("Leads: Ann"), { target: { value: "4" } });
    fireEvent.click(screen.getByText("Record payment"));
    await waitFor(() => expect(api.payLeads).toHaveBeenCalledTimes(3));
    expect(api.payLeads.mock.calls[2][0].idempotencyKey).not.toBe(first);
  });

  it("repeats a payment with an unknown outcome under the same key after the window was reopened", async () => {
    api.listSalesPage.mockReset();
    api.listSalesPage.mockResolvedValue({
      items: [{ id: "s1", advertiserName: "Ann", settlementCurrency: "EUR", totalPaidAmount: "0" }],
    });
    const view = () => (
      <QueryClientProvider client={new QueryClient()}>
        <PayLeadsModal channels={[]} onClose={vi.fn()} />
      </QueryClientProvider>
    );
    let savedBeforeSending: string | undefined;
    api.payLeads.mockImplementationOnce(async () => {
      savedBeforeSending = JSON.stringify({ ...localStorage });
      throw new Error("Network Error");
    });
    const first = render(view());
    await screen.findByText("Ann");
    fireEvent.change(screen.getByLabelText("Price per lead"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Leads: Ann"), { target: { value: "3" } });
    fireEvent.click(screen.getByText("Record payment"));
    await waitFor(() => expect(api.payLeads).toHaveBeenCalledTimes(1));
    const key = api.payLeads.mock.calls[0][0].idempotencyKey;
    expect(savedBeforeSending).toContain(key);
    first.unmount();
    render(view());
    fireEvent.click(await screen.findByRole("button", { name: /Continue draft/ }));
    await screen.findByText("Ann");
    fireEvent.click(screen.getByText("Record payment"));
    await waitFor(() => expect(api.payLeads).toHaveBeenCalledTimes(2));
    expect(api.payLeads.mock.calls[1][0]).toMatchObject({ idempotencyKey: key, unitPrice: 2, sales: [{ saleId: "s1", count: 3 }] });
    await waitFor(() => expect(JSON.stringify({ ...localStorage })).not.toContain(key));
  });
});
