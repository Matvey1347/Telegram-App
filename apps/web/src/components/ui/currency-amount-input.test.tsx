import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { CurrencyAmountInput } from "./currency-amount-input";

it("chooses the currency inside the money field", async () => {
  const onCurrencyChange = vi.fn();
  render(<CurrencyAmountInput aria-label="Price" currency="UAH" currencies={["UAH", "USD"]} currencyLabel="Currency" onCurrencyChange={onCurrencyChange} />);

  const currency = screen.getByRole("button", { name: "Currency: грн" });
  expect(currency).toHaveTextContent("грн");
  expect(screen.getByLabelText("Price").parentElement).toContainElement(currency);
  await userEvent.click(currency);
  await userEvent.click(screen.getByRole("button", { name: /USD/ }));
  expect(onCurrencyChange).toHaveBeenCalledWith("USD");
});

it("only shows the currency that the form cannot change", () => {
  render(<CurrencyAmountInput aria-label="Price" currency="UAH" />);
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.getByText("грн")).toBeInTheDocument();
});
