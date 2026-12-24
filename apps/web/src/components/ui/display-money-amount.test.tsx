import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DisplayMoneyAmount } from "./display-money-amount";

const display = vi.hoisted(() => ({ rates: undefined as unknown[] | undefined }));
vi.mock("@/providers/finance-display-provider", () => ({
  useFinanceDisplay: () => ({ canChoose: true, setCurrency: () => undefined, rates: display.rates }),
}));

const money = { amount: "100", currency: "CNY" };

describe("DisplayMoneyAmount CNY display (R9443)", () => {
  it("shows the CNY code and a note, not the yuan symbol, when the rate is missing", () => {
    display.rates = undefined;
    const { container } = render(<DisplayMoneyAmount money={money} compact={false} />);
    expect(container).toHaveTextContent("100.00 CNY");
    expect(container).toHaveTextContent("Exchange rate unavailable");
    expect(container).not.toHaveTextContent("¥");
  });

  it("converts to UAH in both compact and full modes", () => {
    display.rates = [{ id: "r", baseCurrency: "CNY", targetCurrency: "UAH", rate: 6, date: "2026-12-21" }];
    const full = render(<DisplayMoneyAmount money={money} compact={false} />);
    expect(full.container).toHaveTextContent("600.00 ₴");
    full.unmount();
    const compact = render(<DisplayMoneyAmount money={money} />);
    expect(compact.container).toHaveTextContent("600 UAH");
    expect(screen.queryByText(/CNY/)).not.toBeInTheDocument();
  });
});
