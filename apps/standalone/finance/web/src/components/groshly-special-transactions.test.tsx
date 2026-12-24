import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentType } from "react";
import { GroshlyApp } from "@finance-web/groshly/main";
import { initial, today } from "@finance-web/groshly/data";

const App = GroshlyApp as ComponentType<{
  initialData: ReturnType<typeof initial>;
  onSaveLedgerEntry?: (input: { draft: { categoryId?: string | null } }) => Promise<ReturnType<typeof initial>>;
  onChangeRegularPayment?: (input: { id: string; action: string }) => Promise<ReturnType<typeof initial>>;
  onSaveInvestmentMovement?: (input: { id: string; mode: string; amount: number; accountId: string; occurredAt: string; idempotencyKey: string }) => Promise<ReturnType<typeof initial>>;
  onOpenInvestment?: (id: string) => Promise<unknown>;
  onDeleteLedgerEntry?: (entry: { id: string; type: string; growthDebtId?: string }) => Promise<ReturnType<typeof initial>>;
}>;

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} unobserve() {} });
});

function snapshot() {
  const data = initial();
  data.onboarded = true;
  data.lang = "en";
  return data;
}

describe("Groshly special transactions", () => {
  it("uses the chosen refund currency and preserves the form when a rate is unavailable", async () => {
    const data = snapshot();
    data.splitExpenses = true;
    data.accounts = [
      { ...data.accounts[0], id: "card", name: "PLN card", currency: "PLN" },
      { ...data.accounts[0], id: "cash", name: "EUR cash", currency: "EUR" },
    ];
    const save = vi.fn().mockRejectedValue({ response: { data: { message: "An exchange rate is unavailable." } } });
    render(<App initialData={data} onSaveLedgerEntry={save} />);
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    fireEvent.click(screen.getByRole("button", { name: /Add expense/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "AMOUNT" }), { target: { value: "120" } });
    fireEvent.click(screen.getByRole("switch"));
    fireEvent.change(screen.getByRole("textbox", { name: "REFUND AMOUNT" }), { target: { value: "30" } });
    fireEvent.click(screen.getByRole("button", { name: "Choose a refund account" }));
    fireEvent.click(screen.getByRole("button", { name: /EUR cash/ }));
    const received = screen.getByRole("textbox", { name: "RECEIVED AMOUNT" });
    fireEvent.change(received, { target: { value: "7.05" } });
    fireEvent.change(screen.getByPlaceholderText("e.g. Alex"), { target: { value: "Ana" } });
    fireEvent.click(screen.getByRole("button", { name: "Create transaction" }));
    await screen.findByText("No exchange rate is available for the transaction date");
    expect(received).toHaveValue("7.05");
    expect(save).toHaveBeenCalledWith(expect.objectContaining({
      draft: expect.objectContaining({
        accountId: "card", amount: 120,
        sharedRows: [expect.objectContaining({ person: "Ana", amount: "30", refundAccountId: "cash", refundAmount: "7.05" })],
      }),
    }));
  });

  it.each(["closed", "deleted"])("clears a debt %s while editing a shared expense", (state) => {
    const data = snapshot();
    const account = data.accounts[0];
    const debt = { id: "receivable", name: "Dinner debt", direction: "owed", accountId: account.id, remaining: 100 };
    data.debts = [debt] as never;
    data.splitExpenses = true;
    const view = render(<App initialData={data} />);
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    fireEvent.click(screen.getByRole("button", { name: /Add expense/ }));
    fireEvent.click(screen.getByRole("switch"));
    fireEvent.click(screen.getByRole("button", { name: "Choose existing" }));
    const picker = screen.getByRole("button", { name: "Choose a debt" });
    fireEvent.click(picker);
    fireEvent.click(screen.getByRole("button", { name: /Dinner debt/ }));
    expect(picker).toHaveTextContent("Dinner debt");

    view.rerender(<App initialData={{ ...data, debts: (state === "closed" ? [{ ...debt, remaining: 0 }] : []) as never }} />);
    expect(screen.getByRole("button", { name: "Create new debt" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByPlaceholderText("e.g. Alex")).toHaveValue("");
  });

  function openSharedForm(data: ReturnType<typeof snapshot>, save?: ReturnType<typeof vi.fn>) {
    data.splitExpenses = true;
    render(<App initialData={data} onSaveLedgerEntry={save as never} />);
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    fireEvent.click(screen.getByRole("button", { name: /Add expense/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "AMOUNT" }), { target: { value: "100" } });
    fireEvent.click(screen.getByRole("switch"));
  }

  it("starts on Received now with a single amount, person and account and nothing about debts", () => {
    openSharedForm(snapshot(), vi.fn());
    expect(screen.getByText("Add refund", { selector: "b" })).toBeInTheDocument();
    expect(screen.queryByText(/Participant/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Received now" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Debt" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getAllByRole("textbox", { name: /AMOUNT/ })).toHaveLength(2); // the expense and one refund amount
    expect(screen.queryByRole("textbox", { name: "RECEIVED AMOUNT" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Choose a refund account" })).toBeInTheDocument();
    expect(screen.getByPlaceholderText("e.g. Alex")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create new debt" })).not.toBeInTheDocument();
  });

  it("saves one amount as both the share and the received amount for the same currency", async () => {
    const save = vi.fn().mockResolvedValue(snapshot());
    openSharedForm(snapshot(), save);
    fireEvent.change(screen.getByRole("textbox", { name: "REFUND AMOUNT" }), { target: { value: "35" } });
    fireEvent.change(screen.getByPlaceholderText("e.g. Alex"), { target: { value: "Ana" } });
    fireEvent.click(screen.getByRole("button", { name: "Create transaction" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][0].draft.sharedRows[0]).toMatchObject({ amount: "35", refundAmount: "35", person: "Ana" });
  });

  it("shows the debt actions instead of refund fields and keeps them apart", () => {
    const data = snapshot();
    data.debts = [{ id: "d1", name: "Dinner debt", direction: "owed", accountId: data.accounts[0].id, remaining: 10 }] as never;
    openSharedForm(data, vi.fn());
    fireEvent.click(screen.getByRole("button", { name: "Debt" }));
    expect(screen.getByRole("button", { name: "Create new debt" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Choose existing" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Choose a refund account" })).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "DEBT AMOUNT" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Choose existing" }));
    expect(screen.queryByPlaceholderText("e.g. Alex")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Choose a debt" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Received now" }));
    expect(screen.getByRole("button", { name: "Choose a refund account" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Choose a debt" })).not.toBeInTheDocument();
  });

  it("shows a receipt for Add expense and opens the expense form", () => {
    render(<App initialData={snapshot()} />);
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    const expense = screen.getByRole("button", { name: /Add expense/ });
    expect(expense.querySelector("svg.lucide-receipt-text")).toBeInTheDocument();

    fireEvent.click(expense);
    expect(screen.getByRole("heading", { name: "New expense" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Add expense/ })).not.toBeInTheDocument();
  });

  it("keeps an investment address and restores its details after a reload", async () => {
    const data = snapshot();
    data.investments = [{ id: "asset", name: "Fund", currency: "UAH", accountId: "a1", invested: 100, returned: 0, value: 100, events: [] }] as never;
    const detail = vi.fn().mockResolvedValue({ events: [{ id: "event", date: "2026-11-12", type: "deposit", amount: 25, accountId: "a1" }] });
    const view = render(<App initialData={data} onOpenInvestment={detail} />);
    fireEvent.click(screen.getByRole("link", { name: /Investments/ }));
    fireEvent.click(screen.getByRole("button", { name: /Fund/ }));
    fireEvent.click(screen.getByRole("button", { name: "Open full details" }));
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("investment")).toBe("asset"));
    view.unmount();
    render(<App initialData={data} onOpenInvestment={detail} />);
    await waitFor(() => expect(screen.getByText("Investment details")).toBeInTheDocument());
    await waitFor(() => expect(detail).toHaveBeenCalledTimes(2));
    expect(screen.getByText("Movement history")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(window.location.search).not.toContain("investment=");
  });
  it("waits for a contribution to be saved and uses the server snapshot", async () => {
    const data = snapshot();
    data.investments = [{ id: "asset", name: "Fund", currency: "UAH", accountId: "a1", invested: 100, returned: 0, value: 100, events: [] }] as never;
    const saved: typeof data = { ...data, investments: [{ id: "asset", name: "Fund", currency: "UAH", accountId: "a1", invested: 112.5, returned: 0, value: 100, events: [] }] as never };
    let resolve!: (value: typeof data) => void;
    const save = vi.fn(() => new Promise<typeof data>((done) => { resolve = done; }));
    render(<App initialData={data} onSaveInvestmentMovement={save} />);
    fireEvent.click(screen.getByRole("link", { name: /Investments/ }));
    fireEvent.click(screen.getByRole("button", { name: /Fund/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add contribution" }));
    const amount = screen.getByRole("textbox", { name: "ACCOUNT AMOUNT" });
    const button = screen.getByRole("button", { name: "Save" });
    for (const invalid of ["12.", "1e3", "12,345"]) {
      fireEvent.change(amount, { target: { value: invalid } });
      expect(amount).toBeInvalid();
      expect(button).toBeDisabled();
      expect(save).not.toHaveBeenCalled();
    }
    fireEvent.change(amount, { target: { value: "12,5" } });
    expect(amount).toBeValid();
    fireEvent.click(button);
    expect(screen.getByText("Saving operation")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "ACCOUNT AMOUNT" })).not.toBeInTheDocument();
    expect(screen.queryByText("Investment updated")).not.toBeInTheDocument();
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ id: "asset", mode: "deposit", amount: 12.5, accountId: "a1", idempotencyKey: expect.any(String) }));
    resolve(saved);
    await waitFor(() => expect(screen.getByText("Investment updated")).toBeInTheDocument());
    expect(screen.getAllByText(/112[.,]50/).length).toBeGreaterThan(0);
  });

  it("shows a failure alert and reuses the request key on retry", async () => {
    const data = snapshot();
    data.investments = [{ id: "asset", name: "Fund", currency: "UAH", accountId: "a1", invested: 100, returned: 0, value: 100, events: [] }] as never;
    const save = vi.fn().mockRejectedValue(new Error("unavailable"));
    render(<App initialData={data} onSaveInvestmentMovement={save} />);
    fireEvent.click(screen.getByRole("link", { name: /Investments/ }));
    fireEvent.click(screen.getByRole("button", { name: /Fund/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add contribution" }));
    fireEvent.change(screen.getByRole("textbox", { name: "ACCOUNT AMOUNT" }), { target: { value: "25" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByText("Could not save the operation. Please try again.")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /Fund/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add contribution" }));
    fireEvent.change(screen.getByRole("textbox", { name: "ACCOUNT AMOUNT" }), { target: { value: "25" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[0][0]).toEqual(save.mock.calls[1][0]);
  });
  it("accepts a different account currency and previews the converted contribution", async () => {
    const data = snapshot();
    data.rates = { UAH: 1, PLN: 10, USD: 40, EUR: 45 };
    data.investments = [{ id: "asset", name: "Fund", currency: "PLN", invested: 100, returned: 0, value: 100, events: [] }] as never;
    const save = vi.fn().mockResolvedValue(data);
    render(<App initialData={data} onSaveInvestmentMovement={save} />);
    fireEvent.click(screen.getByRole("link", { name: /Investments/ }));
    fireEvent.click(screen.getByRole("button", { name: /Fund/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add contribution" }));
    fireEvent.click(screen.getByRole("button", { name: "Select account" }));
    fireEvent.click(screen.getByRole("button", { name: /Доларові заощадження/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "ACCOUNT AMOUNT" }), { target: { value: "25" } });
    expect(screen.getByText(/Estimated in investment currency/)).toHaveTextContent("100 zł");
    expect(screen.getByText(/Estimated rate/)).toHaveTextContent("1 USD ≈ 4.0000 PLN");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ amount: 25, accountId: "a5" })));
  });
  it("validates the amount before confirming a recurring payment", async () => {
    const data = snapshot();
    data.recurring = [{ ...data.recurring[0], id: "plan", title: "Test plan" }];
    const save = vi.fn().mockResolvedValue(data);
    render(<App initialData={data} onSaveLedgerEntry={save} />);
    fireEvent.click(screen.getByRole("link", { name: /Recurring payments/ }));
    fireEvent.click(screen.getByRole("button", { name: /Test plan/ }));
    fireEvent.click(screen.getByRole("button", { name: "Pay now" }));
    const amount = screen.getByRole("textbox", { name: "AMOUNT" });
    fireEvent.click(screen.getByRole("button", { name: "Choose category" }));
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Food/ }));
    const button = screen.getByRole("button", { name: "Record payment" });
    for (const invalid of ["12.", "1e3"]) {
      fireEvent.change(amount, { target: { value: invalid } });
      fireEvent.click(button);
      expect(save).not.toHaveBeenCalled();
    }
    fireEvent.change(amount, { target: { value: "12,5" } });
    fireEvent.click(button);
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(save.mock.calls[0][0].draft.amount).toBe(12.5);
  });

  it("removes a cancelled recurring payment from the visible list", async () => {
    const data = snapshot();
    data.recurring = [{ ...data.recurring[0], id: "cancel-me", title: "Sample plan" }];
    const next = { ...data, recurring: [] };
    const change = vi.fn().mockResolvedValue(next);
    render(<App initialData={data} onChangeRegularPayment={change} />);
    fireEvent.click(screen.getByRole("link", { name: /Recurring payments/ }));
    fireEvent.click(screen.getByRole("button", { name: /Sample plan/ }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /Sample plan/ })).not.toBeInTheDocument());
    expect(change).toHaveBeenCalledWith({ id: "cancel-me", action: "cancel" });
  });

  it("keeps the payment visible when cancellation fails", async () => {
    const data = snapshot();
    data.recurring = [{ ...data.recurring[0], id: "keep-me", title: "Active plan" }];
    const change = vi.fn().mockRejectedValue(new Error("unavailable"));
    render(<App initialData={data} onChangeRegularPayment={change} />);
    fireEvent.click(screen.getByRole("link", { name: /Recurring payments/ }));
    fireEvent.click(screen.getByRole("button", { name: /Active plan/ }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.getByText("Could not cancel payment")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: /Active plan/ })).toBeInTheDocument();
  });

  it("filters debts by direction when switching tabs", () => {
    const data = snapshot();
    data.debts = [
      { ...data.debts[0], id: "owed", name: "Alex", direction: "owed" },
      { ...data.debts[0], id: "owe", name: "Sam", direction: "owe" },
    ];
    render(<App initialData={data} />);
    fireEvent.click(screen.getByRole("link", { name: /Debts/ }));
    expect(screen.getByRole("button", { name: /Debt details: Alex/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Debt details: Sam/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "I owe" }));
    expect(screen.getByRole("button", { name: /Debt details: Sam/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Debt details: Alex/ })).not.toBeInTheDocument();
  });

  it.each([
    ["USD", 200],
    ["PLN", 50],
  ])("keeps the sent amount and saves the actual receipt when swapping USD and %s", async (currency, automatic) => {
    window.history.replaceState(null, "", "/app");
    const data = snapshot();
    data.accounts = [
      { id: "cash", name: "Cash", emoji: "💵", balance: 500, currency: "USD" },
      { id: "bank", name: "Bank", emoji: "💳", balance: 800, currency },
    ];
    data.rates = { UAH: 1, USD: 40, PLN: 10, EUR: 45 };
    const save = vi.fn().mockResolvedValue(data);
    render(<App initialData={data} onSaveLedgerEntry={save} />);
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    fireEvent.click(screen.getByRole("button", { name: /Transfer between accounts/ }));
    const sent = screen.getByRole("textbox", { name: "TRANSFER AMOUNT" });
    const received = screen.getByRole("textbox", { name: "RECEIVED AMOUNT" });
    fireEvent.change(sent, { target: { value: "200" } });
    fireEvent.change(received, { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: "Swap accounts" }));
    expect(sent).toHaveValue("200");
    expect(screen.getByRole("button", { name: "Send from account" })).toHaveTextContent("Bank");
    expect(screen.getByRole("button", { name: "Receive in account" })).toHaveTextContent("Cash");

    expect(received).toHaveValue("");
    expect(received).toHaveAttribute("placeholder", automatic.toFixed(2));
    const submit = screen.getByRole("button", { name: "Transfer money" });
    fireEvent.change(received, { target: { value: "0" } });
    expect(submit).toBeDisabled();
    fireEvent.change(received, { target: { value: "12,34" } });
    fireEvent.change(sent, { target: { value: "201" } });
    expect(received).toHaveValue("12.34");
    fireEvent.change(sent, { target: { value: "200" } });
    fireEvent.click(submit);
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({
      draft: expect.objectContaining({ fromId: "bank", toId: "cash", amount: 200, receivedAmount: 12.34 }),
    })));
  });

  it.each([
    { currency: "USD", stored: 100, credited: 150 },
    { currency: "PLN", stored: 400, credited: 600 },
    { currency: "PLN", stored: 385, credited: 385 },
    { currency: "USD", stored: 95, credited: 95 },
  ])("credits $credited when editing a saved $currency transfer with receipt $stored", async ({ currency, stored, credited }) => {
    const data = snapshot();
    data.accounts = [
      { id: "source", name: "Source", emoji: "💵", balance: 500, currency: "USD" },
      { id: "target", name: "Target", emoji: "💳", balance: stored, currency },
    ];
    data.rates = { UAH: 1, USD: 40, PLN: 10, EUR: 45 };
    data.transactions = [{
      id: "transfer", type: "transfer", title: "Saved transfer", amount: 100,
      currency: "USD", receivedAmount: stored, receivedCurrency: currency,
      fromId: "source", toId: "target", date: today(),
    }] as unknown as typeof data.transactions;
    const save = vi.fn().mockResolvedValue(data);
    render(<App initialData={data} onSaveLedgerEntry={save} />);
    fireEvent.click(screen.getByRole("button", { name: /Activity/ }));
    fireEvent.click(screen.getByRole("button", { name: /Saved transfer/ }));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const received = screen.getByRole("textbox", { name: "RECEIVED AMOUNT" });
    expect(received).toHaveValue(String(stored));
    fireEvent.change(screen.getByRole("textbox", { name: "TRANSFER AMOUNT" }), { target: { value: "150" } });
    if (credited === stored) expect(received).toHaveValue(String(stored));
    else expect(received).toHaveAttribute("placeholder", credited.toFixed(2));
    fireEvent.click(screen.getByRole("button", { name: "Transfer money" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({
      draft: expect.objectContaining({ amount: 150, receivedAmount: credited }),
    })));
  });

  it("keeps the saved debit and credit when changing only transfer metadata", async () => {
    const data = snapshot();
    data.accounts = [
      { id: "source", name: "Source", emoji: "💵", balance: 500, currency: "USD" },
      { id: "target", name: "Target", emoji: "💳", balance: 385, currency: "PLN" },
    ];
    data.rates = { UAH: 1, USD: 40, PLN: 10, EUR: 45 };
    data.transactions = [{
      id: "transfer", type: "transfer", title: "Saved transfer", amount: 100,
      currency: "USD", receivedAmount: 385, receivedCurrency: "PLN",
      fromId: "source", toId: "target", date: today(),
    }] as unknown as typeof data.transactions;
    const save = vi.fn().mockResolvedValue(data);
    render(<App initialData={data} onSaveLedgerEntry={save} />);
    fireEvent.click(screen.getByRole("button", { name: /Activity/ }));
    fireEvent.click(screen.getByRole("button", { name: /Saved transfer/ }));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByDisplayValue("Saved transfer"), { target: { value: "Renamed transfer" } });
    fireEvent.click(screen.getByRole("button", { name: "Transfer money" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({
      draft: expect.objectContaining({ title: "Renamed transfer", amount: 100, receivedAmount: 385 }),
    })));
  });

  it("can restore the automatic rate after editing a transfer whose source was emptied", async () => {
    const data = snapshot();
    data.accounts = [
      { id: "source", name: "Source", emoji: "💵", balance: 0, currency: "USD" },
      { id: "target", name: "Target", emoji: "💳", balance: 249.1, currency: "PLN" },
    ];
    data.rates = { UAH: 1, USD: 39.065435568, PLN: 10, EUR: 48.2 };
    data.transactions = [{ id: "transfer", type: "transfer", title: "Exchange", amount: 249.1, currency: "USD", receivedAmount: 249.1, receivedCurrency: "PLN", fromId: "source", toId: "target", date: today() }] as unknown as typeof data.transactions;
    const onSaveLedgerEntry = vi.fn().mockResolvedValue(data);
    render(<App initialData={data} onSaveLedgerEntry={onSaveLedgerEntry} />);
    fireEvent.click(screen.getByRole("button", { name: /Activity/ }));
    fireEvent.click(screen.getByRole("button", { name: /Exchange/ }));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByRole("textbox", { name: "RECEIVED AMOUNT" })).toHaveValue("249.1");
    fireEvent.click(screen.getByRole("button", { name: "Restore automatic rate" }));
    fireEvent.click(screen.getByRole("button", { name: /Transfer money/ }));
    await waitFor(() => expect(onSaveLedgerEntry).toHaveBeenCalledOnce());
    expect(onSaveLedgerEntry.mock.calls[0][0].draft.receivedAmount).toBe(973.12);
  });

  it("requires sign-in before showing the AI message composer", () => {
    render(<App initialData={snapshot()} />);
    fireEvent.click(screen.getByRole("button", { name: /AI/ }));
    expect(screen.getByRole("button", { name: "Sign in" })).toBeVisible();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send" })).not.toBeInTheDocument();
  });

  it("edits an investment cash flow without requiring or sending a category", async () => {
    const data = snapshot();
    data.transactions = [{
      id: "investment-cash-flow", type: "expense", purpose: "INVESTMENT_CONTRIBUTION",
      amount: 100, accountId: "a1", categoryId: null, title: "Index fund", date: today(), currency: "UAH",
    }] as unknown as typeof data.transactions;
    const onSaveLedgerEntry = vi.fn().mockResolvedValue(data);
    render(<App initialData={data} onSaveLedgerEntry={onSaveLedgerEntry} />);
    fireEvent.click(screen.getByRole("button", { name: /Activity/ }));
    fireEvent.click(screen.getByRole("button", { name: /Index fund/ }));
    expect(screen.getByText("Invested")).toBeInTheDocument();
    expect(screen.queryByText("Category")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.queryByRole("button", { name: "Choose category" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onSaveLedgerEntry).toHaveBeenCalledOnce());
    expect(onSaveLedgerEntry.mock.calls[0][0].draft.categoryId).toBeNull();
  });

  it("opens the source debt instead of the ledger editor for a debt entry", () => {
    const data = snapshot();
    data.transactions = [{
      id: "debt-origin", type: "income", purpose: "PASS_THROUGH", amount: 200,
      accountId: "a1", categoryId: null, title: "Loan from Alex", date: today(), currency: "UAH",
    }] as unknown as typeof data.transactions;
    data.debts = [{ ...data.debts[0], id: "source-debt", name: "Alex", originTransactionId: "debt-origin" }] as unknown as typeof data.debts;
    render(<App initialData={data} />);
    fireEvent.click(screen.getByRole("button", { name: /Activity/ }));
    fireEvent.click(screen.getByRole("button", { name: /Loan from Alex/ }));
    expect(screen.getByText("Borrowed")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit debt" }));
    expect(screen.getByText("Alex")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save changes" })).not.toBeInTheDocument();
  });

  it("opens a linked partial settlement's protected debt instead of the ledger editor", () => {
    const data = snapshot();
    data.transactions = [{
      id: "partial", type: "income", purpose: "REIMBURSEMENT", amount: 200,
      accountId: "a1", categoryId: null, title: "Partial from Alex", date: today(), currency: "UAH",
      debtSettlementDebtId: "source-debt",
    }] as unknown as typeof data.transactions;
    data.debts = [{ ...data.debts[0], id: "source-debt", name: "Alex", hasSettlementHistory: true }] as unknown as typeof data.debts;
    render(<App initialData={data} />);
    fireEvent.click(screen.getByRole("button", { name: /Activity/ }));
    fireEvent.click(screen.getByRole("button", { name: /Partial from Alex/ }));
    fireEvent.click(screen.getByRole("button", { name: "Open debt" }));
    expect(screen.getByText("Alex")).toBeInTheDocument();
    expect(screen.getByText(/Recorded repayment history is protected/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
  });

  it.each([false, true])("shows a linked share and the correct debt action (mixed: %s)", async (mixed) => {
    const data = snapshot();
    data.debts = [{ ...data.debts[0], id: "created", name: "New participant" }] as never;
    data.transactions = [{
      id: "shared", type: "expense", purpose: "ORDINARY", amount: 100,
      economicAmount: 50, title: "Shared dinner", accountId: "a1", date: today(), currency: "UAH",
      growthDebtId: "linked", shares: [{ debtId: "linked", person: "Alex balance", amount: "20" }],
      ...(mixed ? { originatedDebtId: "created" } : {}),
    }] as never;
    const remove = vi.fn().mockResolvedValue(data);
    render(<App initialData={data} onDeleteLedgerEntry={remove} />);
    fireEvent.click(screen.getByRole("button", { name: /Activity/ }));
    fireEvent.click(screen.getByRole("button", { name: /Shared dinner/ }));
    expect(screen.getByText("Alex balance")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    if (mixed) {
      expect(screen.queryByRole("button", { name: "Delete shared expense" })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Open debt" }));
      expect(screen.getByText("New participant")).toBeInTheDocument();
      expect(remove).not.toHaveBeenCalled();
      return;
    }
    fireEvent.click(screen.getByRole("button", { name: "Delete shared expense" }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith({ id: "shared", type: "expense", growthDebtId: "linked" }));
  });

  it("shows that a partial repayment is partial, its debt, spending and remaining debt", () => {
    const data = snapshot();
    data.transactions = [{
      id: "partial-detail", type: "income", purpose: "REIMBURSEMENT", amount: 200, economicAmount: "0",
      accountId: "a1", categoryId: null, title: "Partial from Alex", date: today(), currency: "UAH",
      debtSettlementDebtId: "source-debt",
    }] as unknown as typeof data.transactions;
    data.debts = [{ ...data.debts[0], id: "source-debt", name: "Alex", remaining: 300, currency: "UAH" }] as unknown as typeof data.debts;
    render(<App initialData={data} />);
    fireEvent.click(screen.getByRole("button", { name: /Activity/ }));
    fireEvent.click(screen.getByRole("button", { name: /Partial from Alex/ }));
    expect(screen.getByText("Partial repayment")).toBeInTheDocument();
    expect(screen.getByText("Debt").nextElementSibling).toHaveTextContent("Alex");
    expect(screen.getByText("Applied to debt").nextElementSibling).toHaveTextContent("200");
    expect(screen.getByText("Actual spending").nextElementSibling).toHaveTextContent("0");
    expect(screen.getByText("Debt remaining").nextElementSibling).toHaveTextContent("300");
  });

  it("does not show partial-repayment rows for a full settlement", () => {
    const data = snapshot();
    data.transactions = [{
      id: "full-detail", type: "income", purpose: "REIMBURSEMENT", amount: 200, economicAmount: "0",
      accountId: "a1", categoryId: null, title: "Full from Alex", date: today(), currency: "UAH",
      debtSettlementDebtId: "settled-debt",
    }] as unknown as typeof data.transactions;
    data.debts = [];
    render(<App initialData={data} />);
    fireEvent.click(screen.getByRole("button", { name: /Activity/ }));
    fireEvent.click(screen.getByRole("button", { name: /Full from Alex/ }));
    expect(screen.queryByText("Partial repayment")).not.toBeInTheDocument();
    expect(screen.queryByText("Applied to debt")).not.toBeInTheDocument();
  });

  it("shows localized category names and returns from chart drilldown", () => {
    const data = snapshot();
    data.transactions = data.transactions.map((transaction) => ({ ...transaction, date: today() }));
    render(<App initialData={data} />);
    fireEvent.click(screen.getAllByRole("button", { name: /Insights/ })[0]);
    const groceries = screen.getByRole("button", { name: /Groceries:/ });
    expect(groceries).toHaveTextContent("Groceries");
    expect(groceries).toHaveTextContent("🛒");
    fireEvent.click(groceries);
    expect(screen.getByRole("button", { name: "Back to insights" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back to insights" }));
    expect(screen.getByRole("heading", { name: "Insights" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Activity/ }));
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    fireEvent.click(screen.getByRole("button", { name: "Filter by category" }));
    expect(screen.getByRole("button", { name: /🛒.*Groceries/ })).toBeInTheDocument();
  });
});
