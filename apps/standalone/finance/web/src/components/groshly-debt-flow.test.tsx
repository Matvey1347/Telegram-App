import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentType } from "react";
import { GroshlyApp } from "@finance-web/groshly/main";
import type { DebtSettlementCommand } from "@consumer-finance/web/lib/obligations/debt-settlement-command";
import { initial } from "@finance-web/groshly/data";

const TestApp = GroshlyApp as ComponentType<{
  initialData: ReturnType<typeof initial>;
  previewScreen?: string;
  financeBotId?: string;
  assistantProfileId?: string;
  onSettleDebt?: (input: DebtSettlementCommand) => Promise<ReturnType<typeof initial>>;
  onSaveDebt?: (input: { values: { recordTransaction?: boolean } }) => Promise<ReturnType<typeof initial>>;
}>;

beforeEach(() => { localStorage.clear(); window.history.replaceState(null, "", "/"); });
afterEach(() => vi.unstubAllGlobals());

describe("Groshly debt creation", () => {
  it("shows its loading alert while saving a debt without an account transaction", async () => {
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    const data = initial();
    data.onboarded = true;
    data.lang = "en";
    let finish!: (value: ReturnType<typeof initial>) => void;
    const onSaveDebt = vi.fn((input: { values: { recordTransaction?: boolean } }) => {
      expect(input.values).toMatchObject({ amount: "12.5" });
      return new Promise<ReturnType<typeof initial>>((resolve) => { finish = resolve; });
    });
    render(<TestApp initialData={data} onSaveDebt={onSaveDebt} />);

    fireEvent.click(screen.getByRole("button", { name: /all debts/i }));
    fireEvent.click(screen.getByRole("button", { name: "New debt" }));
    fireEvent.change(screen.getByPlaceholderText("e.g. Alex"), { target: { value: "Item" } });
    const amount = screen.getByLabelText("AMOUNT");
    const save = screen.getByRole("button", { name: "Save" });
    for (const invalid of ["12.", "1e3"]) {
      fireEvent.change(amount, { target: { value: invalid } });
      expect(amount).toHaveValue(invalid);
      expect(amount).toHaveAccessibleDescription(/enter a complete amount/i);
      fireEvent.click(save);
      expect(onSaveDebt).not.toHaveBeenCalled();
    }
    fireEvent.change(amount, { target: { value: "12,5" } });
    fireEvent.click(screen.getByRole("switch", { name: "Record in account" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSaveDebt).toHaveBeenCalledOnce());
    expect(onSaveDebt.mock.calls[0]?.[0]?.values.recordTransaction).toBe(false);
    expect(screen.getByText("Creating debt").closest('[role="status"]')).toBeInTheDocument();
    finish(data);
    await waitFor(() => expect(screen.getByText("Debt created")).toBeInTheDocument());
  });
});

describe("Groshly debt settlement", () => {
  it("recovers a lost full-payment response after reopening, even without an open debt", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    const data = initial();
    data.onboarded = true;
    data.lang = "en";
    const final = { ...data, debts: [] };
    const settle = vi.fn().mockRejectedValueOnce(new Error("HTTP response lost")).mockResolvedValueOnce(final);
    const props = { financeBotId: "bot", assistantProfileId: "profile", previewScreen: "debts", onSettleDebt: settle };
    const view = render(<TestApp {...props} initialData={data} />);
    fireEvent.click(screen.getByRole("button", { name: "Record repayment" }));
    expect(screen.getByText(/Cross-currency repayment is not supported/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Receiving account" }));
    expect(screen.queryByRole("button", { name: /Злоті/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Основний рахунок/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "REPAYMENT AMOUNT" }), { target: { value: "2400" } });
    fireEvent.click(screen.getByRole("button", { name: "Save repayment" }));
    await waitFor(() => expect(settle).toHaveBeenCalledOnce());
    await screen.findByText("Could not confirm repayment");
    const command = settle.mock.calls[0][0];
    expect(command).toMatchObject({ id: "d1", accountId: "a1", amount: "2400", clientCommandId: expect.any(String) });
    view.unmount();

    render(<TestApp {...props} initialData={final} />);
    fireEvent.click(screen.getByRole("button", { name: "Check / retry repayment" }));
    await waitFor(() => expect(settle).toHaveBeenCalledTimes(2));
    expect(settle.mock.calls[1][0]).toEqual(command);
    await screen.findByText("Repayment saved");
    expect(screen.queryByRole("button", { name: "Check / retry repayment" })).not.toBeInTheDocument();
  });
});

describe("Groshly debt offset", () => {
  const setup = (counterCurrency = "UAH") => {
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    const data = initial();
    data.onboarded = true;
    data.lang = "en";
    const base = { accountId: "a1", currency: "UAH", due: "2027-01-01", notes: "", repayments: [] };
    const debts = [
      { ...base, id: "mine", version: 3, name: "My debt", emoji: "🤝", direction: "owe", amount: 900, remaining: 900 },
      { ...base, id: "theirs", version: 5, name: "Their debt", emoji: "🤝", direction: "owed", amount: 250, remaining: 250, currency: counterCurrency },
    ];
    const settle = vi.fn().mockResolvedValue({ ...data, debts });
    render(<TestApp initialData={{ ...data, debts } as never} financeBotId="bot" assistantProfileId="profile" previewScreen="debts" onSettleDebt={settle} />);
    return settle;
  };
  const openRepayment = (direction: string) => {
    fireEvent.click(screen.getByRole("button", { name: direction }));
    fireEvent.click(screen.getByRole("button", { name: "Record repayment" }));
  };

  it("offsets the smaller balance by default and accepts a part of it", async () => {
    const settle = setup();
    openRepayment("I owe");
    fireEvent.click(screen.getByRole("button", { name: "With a debt owed to me" }));
    const amount = screen.getByRole("textbox", { name: "REPAYMENT AMOUNT" });
    expect(amount).toHaveValue("250");
    fireEvent.change(amount, { target: { value: "251" } });
    expect(screen.getByRole("button", { name: "Save repayment" })).toBeDisabled();
    fireEvent.change(amount, { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: "Save repayment" }));
    await waitFor(() => expect(settle).toHaveBeenCalledOnce());
    expect(settle.mock.calls[0][0]).toEqual({
      id: "mine",
      amount: "100",
      offset: { counterDebtId: "theirs", debtVersion: 3, counterDebtVersion: 5 },
      settlementDate: expect.any(String),
      clientCommandId: expect.any(String),
    });
  });

  it.each([
    ["the opposite debt is in another currency", "USD", "I owe"],
    ["the debt is owed to me", "UAH", "Owed to me"],
  ])("keeps the account-only form when %s", (_, currency, direction) => {
    setup(currency);
    openRepayment(direction);
    expect(screen.queryByRole("button", { name: "With a debt owed to me" })).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "REPAYMENT AMOUNT" })).toHaveValue("");
  });

  it("shows the offset in the history of a settled debt", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    const data = initial();
    data.onboarded = true;
    data.lang = "en";
    const settledDebts = [{ id: "closed", name: "Closed debt", direction: "owed", settled: true, amount: 0, remaining: 0,
      accountId: "a1", currency: "UAH", due: "2027-01-01", hasSettlementHistory: true,
      settlements: [{ id: "s1", amount: 250, date: "2026-12-28", counterDebtName: "My debt" }] }];
    render(<TestApp initialData={{ ...data, debts: [], settledDebts } as never} previewScreen="debts" />);
    fireEvent.click(screen.getByText("Settled"));
    fireEvent.click(screen.getByRole("button", { name: /Closed debt/ }));
    expect(screen.getByText("2026-12-28 · Offset: My debt")).toBeInTheDocument();
  });
});
