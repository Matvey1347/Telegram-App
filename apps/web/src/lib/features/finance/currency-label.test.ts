import { expect, it } from "vitest";
import { currencyLabel, moneyLabel } from "./currency-label";

it("writes hryvnias in small letters in Russian and keeps the code of other currencies", () => {
  expect(currencyLabel("uah", "ru")).toBe("грн");
  expect(currencyLabel("UAH", "en")).toBe("UAH");
  expect(currencyLabel("USD", "ru")).toBe("USD");
  expect(currencyLabel(null, "ru")).toBe("");
});

it("groups the amount in the interface language and drops empty cents", () => {
  expect(moneyLabel(1050.82, "UAH", "ru")).toMatch(/^1\s050,82 грн$/);
  expect(moneyLabel("1050", "UAH", "ru")).toMatch(/^1\s050 грн$/);
  expect(moneyLabel(1050.5, "EUR", "en")).toBe("1,050.50 EUR");
});
