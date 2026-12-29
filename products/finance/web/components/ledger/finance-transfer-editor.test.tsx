import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render as baseRender, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ConsumerFinanceAccount,
  ConsumerFinanceTransfer,
} from "@telegram-system/shared";
import { FinanceTransferEditor } from "@consumer-finance/web/components/ledger/finance-transfer-editor";
import { FinanceFeedbackProvider } from "@consumer-finance/web/components/ui/finance-feedback";

const render = (ui: React.ReactElement, options?: Parameters<typeof baseRender>[1]) =>
  baseRender(ui, { wrapper: FinanceFeedbackProvider, ...options });

const apiMocks = vi.hoisted(() => ({
  createTransfer: vi.fn(),
  updateTransfer: vi.fn(),
}));

vi.mock("@consumer-finance/web/lib/api/consumer-finance-api", () => ({
  consumerFinanceApi: apiMocks,
}));

const account = (
  id: string,
  name: string,
  archivedAt?: string,
): ConsumerFinanceAccount => ({
  id,
  name,
  iconPresentation: { type: "unicode", value: "💳" },
  type: "CARD",
  currency: "USD",
  openingBalance: "0",
  balance: "10",
  defaultCurrency: "USD",
  archivedAt,
});
const eur = (id: string, name: string): ConsumerFinanceAccount => ({
  ...account(id, name),
  currency: "EUR",
});
const accounts = [account("a", "Cash"), account("b", "Card")];
const renderEditor = (
  props: Partial<React.ComponentProps<typeof FinanceTransferEditor>> = {},
) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <FinanceTransferEditor
        botId="bot"
        accounts={accounts}
        locale="en"
        timezone="Pacific/Kiritimati"
        editing={null}
        initiallyOpen={false}
        onClose={vi.fn()}
        onSaved={vi.fn()}
        {...props}
      />
    </QueryClientProvider>,
  );

describe("FinanceTransferEditor", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const stored = {
    id: "t",
    fromAccountId: "a",
    toAccountId: "b",
    fromAmount: "7",
    toAmount: "7",
    fromCurrency: "USD",
    toCurrency: "USD",
    exchangeRate: "1",
    occurredAt: "2026-01-01T22:00:00.000Z",
    description: "Move",
  } as unknown as ConsumerFinanceTransfer;

  it("saves from the footer button: closes the window with one saved alert", async () => {
    apiMocks.updateTransfer.mockResolvedValue(stored);
    const onSaved = vi.fn();
    renderEditor({ editing: stored, onSaved });
    const save = screen.getByRole("button", { name: "Save transfer" });
    expect(save.closest("footer")).not.toBeNull();
    expect(save).toHaveAttribute("form");
    fireEvent.click(save);
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(await screen.findAllByText("Saved.")).toHaveLength(1);
  });

  it("keeps the window and entered data on failure with one error alert", async () => {
    apiMocks.updateTransfer.mockRejectedValue(new Error("x"));
    renderEditor({ editing: stored });
    fireEvent.click(screen.getByRole("button", { name: "Save transfer" }));
    expect(await screen.findAllByText("Could not save this transfer.")).toHaveLength(1);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Move")).toBeInTheDocument();
  });

  it("explains a temporary import conflict and keeps the transfer draft", async () => {
    apiMocks.updateTransfer.mockRejectedValue({ isAxiosError: true, response: { status: 409, data: { code: "FINANCE_IMPORT_IN_PROGRESS" } } });
    renderEditor({ editing: stored });
    fireEvent.click(screen.getByRole("button", { name: "Save transfer" }));
    expect(await screen.findByText("Import is in progress. Please try again in a minute.")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Move")).toBeInTheDocument();
  });

  it("loads edit values when the parent switches the keyed editor from create to edit", () => {
    const client = new QueryClient();
    const editing: ConsumerFinanceTransfer = {
      id: "t",
      fromAccountId: "a",
      toAccountId: "b",
      fromAmount: "7",
      toAmount: "7",
      fromCurrency: "USD",
      toCurrency: "USD",
      exchangeRate: "1",
      occurredAt: "2026-01-01T22:00:00.000Z",
      description: "Move",
      fromAccount: {
        id: "a",
        name: "Cash",
        currency: "USD",
        iconPresentation: { type: "unicode", value: "💵" },
      },
      toAccount: {
        id: "b",
        name: "Card",
        currency: "USD",
        iconPresentation: { type: "unicode", value: "💳" },
      },
    };
    const props = {
      botId: "bot",
      accounts,
      locale: "en" as const,
      timezone: "Pacific/Kiritimati",
      initiallyOpen: false,
      onClose: vi.fn(),
      onSaved: vi.fn(),
    };
    const view = render(
      <QueryClientProvider client={client}>
        <FinanceTransferEditor
          key="create-transfer"
          {...props}
          editing={null}
        />
      </QueryClientProvider>,
    );
    view.rerender(
      <QueryClientProvider client={client}>
        <FinanceTransferEditor key={editing.id} {...props} editing={editing} />
      </QueryClientProvider>,
    );
    expect(screen.getAllByDisplayValue("7")).toHaveLength(2);
    expect(screen.getByDisplayValue("Move")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "02.01.2026" }),
    ).toBeInTheDocument();
  });

  it("excludes the source from destination choices and collects both transfer amounts", () => {
    renderEditor();
    fireEvent.click(screen.getByRole("button", { name: /add transfer/i }));
    fireEvent.click(screen.getByRole("button", { name: "Select account" }));
    expect(screen.getAllByRole("button", { name: /Cash.*USD/ })).toHaveLength(
      1,
    );
    expect(screen.getByText(/received amount/i)).toBeInTheDocument();
    expect(screen.queryByText(/^rate$/i)).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /save transfer/i }),
    ).toBeDisabled();
  });

  it("preserves only the archived account selected for each endpoint", () => {
    const archivedAt = "2026-01-01T00:00:00.000Z";
    const rows = [
      account("a", "Archived source", archivedAt),
      account("b", "Active target"),
      account("c", "Other archived", archivedAt),
      account("d", "Other active"),
    ];
    const editing: ConsumerFinanceTransfer = {
      id: "t",
      fromAccountId: "a",
      toAccountId: "b",
      fromAmount: "1",
      toAmount: "1",
      fromCurrency: "USD",
      toCurrency: "USD",
      exchangeRate: "1",
      occurredAt: "2026-01-01T22:00:00.000Z",
      fromAccount: {
        id: "a",
        name: "Archived source",
        currency: "USD",
        iconPresentation: { type: "unicode", value: "💵" },
      },
      toAccount: {
        id: "b",
        name: "Active target",
        currency: "USD",
        iconPresentation: { type: "unicode", value: "💳" },
      },
    };
    renderEditor({ accounts: rows, editing });
    fireEvent.click(screen.getByRole("button", { name: /Archived source/ }));
    expect(
      screen.getAllByRole("button", { name: /Archived source/ }),
    ).toHaveLength(1);
    expect(
      screen.getByRole("option", { name: /Archived source/ }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: /Other archived/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: /Active target/ }),
    ).toHaveLength(1);
    expect(
      screen.getByRole("option", { name: /Other active/ }),
    ).toBeInTheDocument();
  });

  it("still rejects invalid same-account historical data client-side", () => {
    const editing: ConsumerFinanceTransfer = {
      id: "bad",
      fromAccountId: "a",
      toAccountId: "a",
      fromAmount: "1",
      toAmount: "1",
      fromCurrency: "USD",
      toCurrency: "USD",
      exchangeRate: "1",
      occurredAt: "2026-01-01T22:00:00.000Z",
      fromAccount: {
        id: "a",
        name: "Cash",
        currency: "USD",
        iconPresentation: { type: "unicode", value: "💵" },
      },
      toAccount: {
        id: "a",
        name: "Cash",
        currency: "USD",
        iconPresentation: { type: "unicode", value: "💵" },
      },
    };
    renderEditor({ editing });
    expect(
      screen.getByText("Choose two different accounts."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /save transfer/i }),
    ).toBeDisabled();
  });

  it("creates a transfer through the authoritative API response", async () => {
    const saved: ConsumerFinanceTransfer = {
      id: "saved",
      fromAccountId: "a",
      toAccountId: "b",
      fromAmount: "4",
      toAmount: "4",
      fromCurrency: "USD",
      toCurrency: "USD",
      exchangeRate: "1",
      occurredAt: "2026-08-21T12:00:00.000Z",
      fromAccount: {
        id: "a",
        name: "Cash",
        currency: "USD",
        iconPresentation: { type: "unicode", value: "💵" },
      },
      toAccount: {
        id: "b",
        name: "Card",
        currency: "USD",
        iconPresentation: { type: "unicode", value: "💳" },
      },
    };
    apiMocks.createTransfer.mockResolvedValue(saved);
    const onSaved = vi.fn();
    renderEditor({ initiallyOpen: true, onSaved });

    fireEvent.click(screen.getByRole("button", { name: "Select account" }));
    fireEvent.click(screen.getByRole("option", { name: /Card.*USD/ }));
    const amount = screen.getAllByRole("textbox")[0];
    fireEvent.change(amount, { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: "Save transfer" }));

    await waitFor(() => expect(apiMocks.createTransfer).toHaveBeenCalledOnce());
    expect(apiMocks.createTransfer).toHaveBeenCalledWith(
      "bot",
      expect.objectContaining({
        fromAccountId: "a",
        toAccountId: "b",
        amount: "4",
      }),
    );
    expect(onSaved).toHaveBeenCalledWith(saved);
  });

  const pick = (name: RegExp) => {
    fireEvent.click(screen.getByRole("button", { name: "Select account" }));
    fireEvent.click(screen.getByRole("option", { name }));
  };

  it("keeps the sent amount when the swap arrow flips the direction (same currency)", () => {
    renderEditor({ initiallyOpen: true });
    pick(/Card.*USD/);
    fireEvent.change(screen.getAllByRole("textbox")[0], {
      target: { value: "200" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Swap accounts" }));
    expect(screen.getAllByDisplayValue("200")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Save transfer" }));
    return waitFor(() =>
      expect(apiMocks.createTransfer).toHaveBeenCalledWith(
        "bot",
        expect.objectContaining({
          fromAccountId: "b",
          toAccountId: "a",
          amount: "200",
          toAmount: "200",
        }),
      ),
    );
  });

  it("keeps the sent amount across a swap between currencies and falls back to the automatic rate", async () => {
    renderEditor({
      initiallyOpen: true,
      accounts: [account("a", "Cash"), eur("b", "Euro")],
    });
    pick(/Euro.*EUR/);
    fireEvent.change(screen.getAllByRole("textbox")[0], {
      target: { value: "200" },
    });
    fireEvent.change(screen.getAllByRole("textbox")[1], {
      target: { value: "170" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Swap accounts" }));
    expect(screen.getByDisplayValue("200")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("170")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save transfer" }));
    await waitFor(() => expect(apiMocks.createTransfer).toHaveBeenCalledOnce());
    const payload = apiMocks.createTransfer.mock.calls[0][1];
    expect(payload).toMatchObject({
      fromAccountId: "b",
      toAccountId: "a",
      amount: "200",
    });
    expect(payload).not.toHaveProperty("toAmount");
  });

  it("normalizes a manual received amount and rejects invalid submissions", async () => {
    renderEditor({
      initiallyOpen: true,
      accounts: [account("a", "Cash"), eur("b", "Euro")],
    });
    pick(/Euro.*EUR/);
    const sent = screen.getAllByRole("textbox")[0] as HTMLInputElement;
    for (const invalid of ["12.", "1e3", "0"]) {
      fireEvent.change(sent, { target: { value: invalid } });
      expect(sent).toHaveAttribute("aria-invalid", "true");
      fireEvent.submit(sent.form!);
      expect(apiMocks.createTransfer).not.toHaveBeenCalled();
    }
    fireEvent.change(sent, { target: { value: "200" } });
    const amount = screen.getAllByRole("textbox")[1] as HTMLInputElement;
    for (const invalid of ["12.", "1e3", "0"]) {
      fireEvent.change(amount, { target: { value: invalid } });
      expect(amount).toHaveAttribute("aria-invalid", "true");
      expect(screen.getByText(/enter a positive amount/i)).toBeInTheDocument();
      fireEvent.submit(amount.form!);
      expect(apiMocks.createTransfer).not.toHaveBeenCalled();
    }
    fireEvent.change(amount, { target: { value: "12,500" } });
    fireEvent.click(screen.getByRole("button", { name: "Save transfer" }));
    await waitFor(() => expect(apiMocks.createTransfer).toHaveBeenCalledOnce());
    expect(apiMocks.createTransfer.mock.calls[0][1]).toMatchObject({
      amount: "200",
      toAmount: "12.500",
    });
  });

  it("reset clears a manual received amount so the automatic rate is used", async () => {
    renderEditor({
      initiallyOpen: true,
      accounts: [account("a", "Cash"), eur("b", "Euro")],
    });
    pick(/Euro.*EUR/);
    fireEvent.change(screen.getAllByRole("textbox")[0], {
      target: { value: "200" },
    });
    fireEvent.change(screen.getAllByRole("textbox")[1], {
      target: { value: "183.4" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /reset to automatic rate/i }),
    );
    expect(screen.queryByDisplayValue("183.4")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save transfer" }));
    await waitFor(() => expect(apiMocks.createTransfer).toHaveBeenCalledOnce());
    expect(apiMocks.createTransfer.mock.calls[0][1]).not.toHaveProperty(
      "toAmount",
    );
  });

  it("editing a cross-currency transfer recalculates instead of keeping the stored received amount", async () => {
    const mk = (id: string, name: string, currency: string) => ({
      id,
      name,
      currency,
      iconPresentation: { type: "unicode" as const, value: "💳" },
    });
    const editing: ConsumerFinanceTransfer = {
      id: "t",
      fromAccountId: "a",
      toAccountId: "b",
      fromAmount: "100",
      toAmount: "92",
      fromCurrency: "USD",
      toCurrency: "EUR",
      exchangeRate: "0.92",
      occurredAt: "2026-01-01T22:00:00.000Z",
      fromAccount: mk("a", "Cash", "USD"),
      toAccount: mk("b", "Euro", "EUR"),
    };
    apiMocks.updateTransfer.mockResolvedValue(editing);
    renderEditor({
      accounts: [account("a", "Cash"), eur("b", "Euro")],
      editing,
    });
    fireEvent.change(screen.getByDisplayValue("100"), {
      target: { value: "200" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save transfer" }));
    await waitFor(() => expect(apiMocks.updateTransfer).toHaveBeenCalledOnce());
    expect(apiMocks.updateTransfer.mock.calls[0][2]).not.toHaveProperty(
      "toAmount",
    );
  });
});
