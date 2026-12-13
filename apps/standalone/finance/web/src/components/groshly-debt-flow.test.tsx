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
