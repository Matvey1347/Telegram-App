import { FinanceFeedbackProvider } from "@consumer-finance/web/components/ui/finance-feedback";
import { FinanceInvestmentActionModal } from "@consumer-finance/web/components/investments/finance-investment-action-modal";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  render as baseRender,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FinanceInvestmentDetailScreen } from "@consumer-finance/web/components/investments/finance-investment-detail";
import { consumerFinanceKeys } from "@consumer-finance/web/lib/query/consumer-finance-query-keys";

const render = (ui: React.ReactElement, options?: Parameters<typeof baseRender>[1]) =>
  baseRender(ui, { wrapper: FinanceFeedbackProvider, ...options });

const api = vi.hoisted(() => ({
  get: vi.fn(),
  cashFlows: vi.fn(),
  valuations: vi.fn(),
  addValuation: vi.fn(),
  archive: vi.fn(),
  accounts: vi.fn(),
}));
vi.mock("@consumer-finance/web/lib/api/consumer-finance-investments-api", () => ({
  consumerFinanceInvestmentsApi: {
    get: api.get,
    cashFlows: api.cashFlows,
    valuations: api.valuations,
    addValuation: api.addValuation,
    archive: api.archive,
  },
}));
vi.mock("@consumer-finance/web/lib/api/consumer-finance-ledger-api", () => ({
  consumerFinanceLedgerApi: { accounts: api.accounts },
}));

const investment = {
  id: "asset",
  name: "Studio",
  type: "BUSINESS" as const,
  currency: "USD",
  status: "ACTIVE" as const,
  startedAt: "2026-01-01T12:00:00.000Z",
  totalInvested: "10",
  totalReturned: "0",
  currentValue: "12",
  profitLoss: "2",
  returnPercentage: 20,
  createdAt: "2026-01-01",
  updatedAt: "2026-01-01",
  cashFlows: { items: [], nextCursor: "embedded-is-not-terminal" },
  valuations: { items: [], nextCursor: "embedded-is-not-terminal" },
};
const flow = {
  id: "flow-2",
  investmentId: "asset",
  kind: "RETURN" as const,
  accountId: "cash",
  transactionId: "tx",
  amount: "2",
  currency: "USD",
  amountInInvestmentCurrency: "2",
  investmentCurrency: "USD",
  occurredAt: "2026-02-01",
  createdAt: "2026-02-01",
};
const valuation = {
  id: "value-2",
  investmentId: "asset",
  value: "12",
  currency: "USD",
  valuedAt: "2026-02-01",
  createdAt: "2026-02-01",
};

beforeEach(() => {
  api.get.mockReset().mockResolvedValue(investment);
  api.accounts.mockReset().mockResolvedValue([]);
  api.cashFlows
    .mockReset()
    .mockImplementation(
      (_bot: string, _id: string, query: { cursor?: string }) =>
        Promise.resolve(
          query.cursor
            ? { items: [flow], nextCursor: null }
            : { items: [], nextCursor: "flow-next" },
        ),
    );
  api.valuations
    .mockReset()
    .mockImplementation(
      (_bot: string, _id: string, query: { cursor?: string }) =>
        Promise.resolve(
          query.cursor
            ? { items: [valuation], nextCursor: null }
            : { items: [], nextCursor: "value-next" },
        ),
    );
  api.addValuation.mockReset();
  api.archive.mockReset();
});

describe("FinanceInvestmentActionModal amounts", () => {
  it("shows the valuation date, currency and icon and saves the selected correction", () => {
    const onSubmit = vi.fn();
    render(<FinanceInvestmentActionModal open action="VALUATION" investment={investment} accounts={[]} valuations={[valuation]} locale="en" pending={false} onClose={vi.fn()} onSubmit={onSubmit} />);
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /not a correction/i }));
    const option = screen.getByRole("option", { name: /2026-02-01/ });
    expect(option).toHaveTextContent("📅");
    expect(option).toHaveTextContent("12");
    expect(option).toHaveTextContent("$");
    fireEvent.click(option);
    fireEvent.change(dialog.querySelector('input[inputmode="decimal"]')!, { target: { value: "15" } });
    fireEvent.click(dialog.querySelector('button[type="submit"]')!);
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ value: "15", correctsValuationId: "value-2" }));
  });
  it.each([
    ["CONTRIBUTION", "12,5", { amount: "12.5", accountId: "cash" }],
    ["RETURN", "12,500000000000000001", { amount: "12.500000000000000001" }],
    ["VALUATION", "12,5", { value: "12.5" }],
    ["VALUATION", "0", { value: "0" }],
    ["VALUATION", "-0,00", { value: "0.00" }],
    ["CLOSE", "12,5", { amount: "12.5", accountId: "cash" }],
    ["CLOSE", "", { amount: undefined, accountId: undefined }],
  ] as const)("validates %s before submitting %j", (action, input, expected) => {
    const onSubmit = vi.fn();
    render(
      <FinanceInvestmentActionModal
        open
        action={action}
        investment={investment}
        accounts={[{
          id: "cash",
          name: "Cash",
          type: "CASH",
          currency: "USD",
          openingBalance: "0",
          balance: "20",
          defaultCurrency: "USD",
          iconPresentation: { type: "unicode", value: "💵" },
        }]}
        valuations={[]}
        locale="en"
        pending={false}
        onClose={vi.fn()}
        onSubmit={onSubmit}
      />,
    );
    const dialog = screen.getByRole("dialog");
    const amount = dialog.querySelector('input[inputmode="decimal"]')!;
    const save = dialog.querySelector('button[type="submit"]')!;
    const form = dialog.querySelector("form")!;

    for (const invalid of ["12.", "1e3", "-12.5"]) {
      fireEvent.change(amount, { target: { value: invalid } });
      expect(save).toBeDisabled();
      if (action !== "VALUATION") {
        expect(within(dialog).getByText("Enter a positive amount with digits after any decimal separator.")).toBeInTheDocument();
      }
      fireEvent.submit(form);
    }
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.change(amount, { target: { value: input } });
    expect(within(dialog).queryByText("Enter a positive amount with digits after any decimal separator.")).not.toBeInTheDocument();
    expect(save).toBeEnabled();
    fireEvent.click(save);
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining(expected));
  });
});

describe("FinanceInvestmentDetailScreen histories", () => {
  it("loads bounded history pages, exposes loaded valuations to correction, and hides archive while active", async () => {
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <FinanceInvestmentDetailScreen
          botId="bot"
          investmentId="asset"
          locale="en"
          defaultCurrency="USD"
          onBack={vi.fn()}
        />
      </QueryClientProvider>,
    );
    expect(await screen.findByText("Studio")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Archive" })).toBeNull();
    const loadMore = await screen.findAllByRole("button", {
      name: "Load more",
    });
    fireEvent.click(loadMore[0]);
    fireEvent.click(loadMore[1]);
    await waitFor(() =>
      expect(api.cashFlows).toHaveBeenLastCalledWith("bot", "asset", {
        cursor: "embedded-is-not-terminal",
        limit: 50,
      }),
    );
    await waitFor(() =>
      expect(api.valuations).toHaveBeenLastCalledWith("bot", "asset", {
        cursor: "embedded-is-not-terminal",
        limit: 50,
      }),
    );
    expect((await screen.findAllByText("$ 2.00")).length).toBeGreaterThan(1);
    fireEvent.click(screen.getByRole("button", { name: "Valuation" }));
    fireEvent.click(
      screen.getByRole("button", { name: "New valuation (not a correction)" }),
    );
    expect(
      screen.getByRole("option", { name: /2026-02-01.*12/ }),
    ).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledOnce();
    expect(api.cashFlows).toHaveBeenCalledOnce();
    expect(api.valuations).toHaveBeenCalledOnce();
  });

  it("keeps archived investments read-only while preserving their history", async () => {
    api.get.mockResolvedValue({ ...investment, status: "ARCHIVED" });
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <FinanceInvestmentDetailScreen
          botId="bot"
          investmentId="asset"
          locale="en"
          defaultCurrency="USD"
          onBack={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("Studio")).toBeInTheDocument();
    expect(
      screen.getByText("Archived investments are read-only."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.getByText("Cash flows")).toBeInTheDocument();
  });

  it("reuses the valuation idempotency key when a failed submit is retried", async () => {
    api.addValuation
      .mockRejectedValueOnce({ isAxiosError: true, response: { status: 409, data: { code: "FINANCE_IMPORT_IN_PROGRESS" } } })
      .mockResolvedValueOnce({
        investment,
        valuation,
        duplicate: false,
      });
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <FinanceInvestmentDetailScreen
          botId="bot"
          investmentId="asset"
          locale="en"
          defaultCurrency="USD"
          onBack={vi.fn()}
        />
      </QueryClientProvider>,
    );
    await screen.findByText("Studio");
    fireEvent.click(screen.getByRole("button", { name: "Valuation" }));
    const dialog = screen.getByRole("dialog");
    const amount = dialog.querySelector('input[inputmode="decimal"]');
    expect(amount).not.toBeNull();
    fireEvent.change(amount!, { target: { value: "12" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Valuation" }));
    expect(
      await screen.findByText("Import is in progress. Please try again in a minute."),
    ).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Valuation" }));
    await waitFor(() => expect(api.addValuation).toHaveBeenCalledTimes(2));

    expect(api.addValuation.mock.calls[0][2].idempotencyKey).toBe(
      api.addValuation.mock.calls[1][2].idempotencyKey,
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
  });

  it("omits a superseded valuation from the effective trend", async () => {
    api.get.mockResolvedValue({
      ...investment,
      valuations: {
        items: [
          {
            ...valuation,
            id: "old-value",
            value: "10",
            correctedByValuationId: "value-2",
          },
          { ...valuation, correctsValuationId: "old-value" },
        ],
        nextCursor: null,
      },
    });
    render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <FinanceInvestmentDetailScreen
          botId="bot"
          investmentId="asset"
          locale="en"
          defaultCurrency="USD"
          onBack={vi.fn()}
        />
      </QueryClientProvider>,
    );

    const chart = await screen.findByRole("img", { name: /Valuation trend/ });
    expect(chart.getAttribute("aria-label")).toContain("12.00 USD");
    expect(chart.getAttribute("aria-label")).not.toContain("10.00 USD");
  });

  it("invalidates portfolio totals when a closed investment is archived", async () => {
    api.get.mockResolvedValue({ ...investment, status: "CLOSED" });
    api.archive.mockResolvedValue({ ...investment, status: "ARCHIVED" });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    client.setQueryData(consumerFinanceKeys.investmentSummary("bot"), {});
    client.setQueryData(consumerFinanceKeys.dashboard("bot"), {});
    client.setQueryData(consumerFinanceKeys.analytics("bot", {}), {});
    render(
      <QueryClientProvider client={client}>
        <FinanceInvestmentDetailScreen
          botId="bot"
          investmentId="asset"
          locale="en"
          defaultCurrency="USD"
          onBack={vi.fn()}
        />
      </QueryClientProvider>,
    );
    await screen.findByText("Studio");
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(api.archive).toHaveBeenCalledOnce());

    expect(
      client.getQueryState(consumerFinanceKeys.investmentSummary("bot"))
        ?.isInvalidated,
    ).toBe(true);
    expect(
      client.getQueryState(consumerFinanceKeys.dashboard("bot"))?.isInvalidated,
    ).toBe(true);
    expect(
      client.getQueryState(consumerFinanceKeys.analytics("bot", {}))
        ?.isInvalidated,
    ).toBe(true);
  });
});

describe("FinanceInvestmentActionModal save UX", () => {
  const props = {
    open: true,
    action: "VALUATION" as const,
    investment,
    accounts: [],
    valuations: [],
    locale: "en" as const,
    onClose: vi.fn(),
    onSubmit: vi.fn(),
  };

  it("shows the body loader and a disabled footer while pending, without Processing text", () => {
    render(<FinanceInvestmentActionModal {...props} pending />);
    const dialog = screen.getByRole("dialog");
    expect(dialog.querySelector("[data-modal-loader]")).not.toBeNull();
    expect(dialog.querySelector("footer fieldset")).toBeDisabled();
    expect(screen.queryByText(/Processing/)).toBeNull();
  });
});

