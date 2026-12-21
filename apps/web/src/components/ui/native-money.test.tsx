import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NativeMoney } from "./native-money";

const display = vi.hoisted(() => ({ rates: undefined as unknown[] | undefined }));
vi.mock("@/providers/finance-display-provider", () => ({
  useFinanceDisplay: () => ({ canChoose: true, setCurrency: () => undefined, rates: display.rates }),
}));

describe("NativeMoney CNY display (R9443)", () => {
  it("converts CNY to UAH with the finance display rates", () => {
    display.rates = [{ id: "r", baseCurrency: "CNY", targetCurrency: "UAH", rate: 6, date: "2026-12-21" }];
    render(<NativeMoney amount={100} currency="CNY" displayMode="symbol" />);
    expect(screen.getByText("₴ 600.00")).toBeVisible();
  });

  it("shows the CNY code with a note when the rate is missing", () => {
    display.rates = undefined;
    render(<NativeMoney amount={100} currency="CNY" displayMode="symbol" />);
    expect(screen.getByText("100.00 CNY · Exchange rate unavailable")).toBeVisible();
  });

  it("leaves UAH untouched", () => {
    display.rates = undefined;
    render(<NativeMoney amount={100} currency="UAH" />);
    expect(screen.getByText("100.00 UAH")).toBeVisible();
  });
});
