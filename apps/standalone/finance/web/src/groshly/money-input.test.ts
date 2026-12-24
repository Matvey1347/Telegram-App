import { describe, expect, it } from "vitest";
import { parseMoneyInput } from "./money-input";

describe("Groshly money input", () => {
  it.each([
    ["12,5", 12.5],
    ["12.50", 12.5],
    [",05", 0.05],
    ["0", 0],
    ["1000000000000", 1e12],
  ])("parses %s as %s", (text, amount) => {
    expect(parseMoneyInput(text)).toBe(amount);
  });

  it.each(["", "12.", "12,", "1e3", "12,345", "1.2,3", "1000000000000.01"])(
    "rejects %j",
    (text) => expect(parseMoneyInput(text)).toBeNaN(),
  );

  it("allows signed amounts for balances", () => {
    expect(parseMoneyInput("-12,5", true)).toBe(-12.5);
    expect(parseMoneyInput("-12,5")).toBeNaN();
  });
});
