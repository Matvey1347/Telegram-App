import { describe, expect, it } from "vitest";
import { splitAmountEqually } from "./category-split";

describe("splitAmountEqually", () => {
  it.each([
    ["100", 2],
    ["100", 3],
    ["0.05", 3],
    ["1000.01", 7],
  ])("parts of %s over %i categories add up to the total", (amount, n) => {
    const ids = Array.from({ length: n }, (_, i) => `c${i}`);
    const parts = splitAmountEqually(amount, ids);
    const cents = parts.reduce((s, p) => s + Math.round(Number(p.amount) * 100), 0);
    expect(parts).toHaveLength(n);
    expect(cents).toBe(Math.round(Number(amount) * 100));
  });
  it("gives the remainder cent to the first category", () => {
    expect(splitAmountEqually("100", ["a", "b", "c"]).map((p) => p.amount)).toEqual(["33.34", "33.33", "33.33"]);
  });
  it("ignores duplicates and rejects empty or non-positive input", () => {
    expect(splitAmountEqually("10", ["a", "a"])).toHaveLength(1);
    expect(splitAmountEqually("0", ["a"])).toEqual([]);
    expect(splitAmountEqually("10", [])).toEqual([]);
  });
});
