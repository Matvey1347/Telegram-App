import { describe, expect, it } from "vitest";
import { applyCategorySelection } from "./category-selection";

describe("expense category selection", () => {
  it("preserves a manual expense type when adding or removing an extra category", () => {
    const draft = { categoryId: "food", extraCategoryIds: [], necessity: "desired" };
    const categories = [{ id: "food", necessity: "essential" }, { id: "travel", necessity: "optional" }];
    expect(applyCategorySelection(draft, ["food", "travel"], categories).necessity).toBe("desired");
  });
});
