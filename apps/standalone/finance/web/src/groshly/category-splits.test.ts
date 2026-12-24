import { describe, expect, it } from "vitest";
import { analyticsRows, categoryParts, matchesDrilldown } from "./analytics-groups";

const tx = (extra = {}) => ({
  id: "t1", type: "expense", purpose: "ORDINARY", amount: 100, date: "2026-10-26",
  categoryId: "a", splits: [{ categoryId: "a", amount: 33.34 }, { categoryId: "b", amount: 33.33 }, { categoryId: "", amount: 33.33 }],
  ...extra,
});
const cents = (rows: Array<{ amount?: unknown }>) => rows.reduce((s, r) => s + Math.round(Number(r.amount) * 100), 0);

describe("category splits in analytics", () => {
  it("category rows add up to the operation amount", () => {
    const rows: Array<{ amount?: unknown; categoryId?: string }> = analyticsRows([tx()], "expense", "category", null);
    expect(rows.map((r) => r.categoryId)).toEqual(["a", "b", ""]);
    expect(cents(rows)).toBe(10000);
  });
  it("other groupings keep the whole operation once", () => {
    const rows = analyticsRows([tx()], "expense", "account", null);
    expect(rows).toHaveLength(1);
    expect(rows[0].amount).toBe(100);
  });
  it("single-category and legacy operations are untouched", () => {
    const single = tx({ splits: undefined });
    expect(analyticsRows([single], "expense", "category", null)).toEqual([single]);
    expect(categoryParts(single)).toEqual([{ categoryId: "a", amount: 100 }]);
  });
  it("income is never split", () => {
    expect(analyticsRows([tx({ type: "income" })], "income", "category", null)).toHaveLength(1);
  });
  it("history drilldown matches every category of a split operation", () => {
    const category = (id: string) => (id ? { id, name: id, emoji: "x" } : undefined);
    const t = (_u: string, e: string) => e;
    const hit = (key: string) =>
      matchesDrilldown(tx(), { grouping: "category", key }, () => undefined, category, t);
    expect(hit("a")).toBe(true);
    expect(hit("b")).toBe(true);
    expect(hit("unknown")).toBe(true); // deleted category part
    expect(hit("zzz")).toBe(false);
  });
});
