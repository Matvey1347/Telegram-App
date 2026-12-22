import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CurrencyAmountInput } from "./currency-amount-input";
import { IntegerInput } from "./integer-input";

describe("IntegerInput", () => {
  it("keeps only digits, uses the numeric keypad and reports the cleaned value", () => {
    const onChange = vi.fn((event) => event.target.value);
    render(<IntegerInput aria-label="Limit" defaultValue="5" onChange={onChange} />);
    const input = screen.getByLabelText("Limit") as HTMLInputElement;
    expect(input).toHaveAttribute("inputmode", "numeric");
    expect(input).not.toHaveAttribute("type", "number");
    fireEvent.change(input, { target: { value: "12a.5-" } });
    expect(input.value).toBe("125");
    expect(onChange).toHaveReturnedWith("125");
  });

  it("keeps min/max as form validity", () => {
    render(<IntegerInput aria-label="Interval" min={1} max={1440} />);
    const input = screen.getByLabelText("Interval") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "2000" } });
    expect(input.validity.customError).toBe(true);
    fireEvent.change(input, { target: { value: "60" } });
    expect(input.validity.valid).toBe(true);
  });

  it("CurrencyAmountInput keeps the currency visible next to the amount", () => {
    render(<CurrencyAmountInput aria-label="Price" currency="USD" defaultValue="1.5" />);
    expect(screen.getByText("USD")).toBeVisible();
    expect(screen.getByLabelText("Price")).toHaveValue("1.5");
  });
});
