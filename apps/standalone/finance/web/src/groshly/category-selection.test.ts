import { describe, expect, it } from "vitest";
import { applyCategorySelection, categorySelectionValid, selectedCategoryIds } from "./category-selection";

const cats = [
  { id: "a", necessity: "essential" },
  { id: "b", necessity: "optional" },
  { id: "c" },
];

describe("expense category selection", () => {
  it("one category keeps the single-category payload", () => {
    const f = applyCategorySelection({ type: "expense" }, ["b"], cats);
    expect(f).toMatchObject({ categoryId: "b", extraCategoryIds: [], necessity: "optional" });
  });
  it("several categories: first is primary, rest are extras, duplicates dropped", () => {
    const f = applyCategorySelection({}, ["a", "c", "a", "b"], cats);
    expect(f.categoryId).toBe("a");
    expect(f.extraCategoryIds).toEqual(["c", "b"]);
    expect(selectedCategoryIds(f)).toEqual(["a", "c", "b"]);
  });
  it("deselecting the primary promotes the next one; clearing empties and is invalid", () => {
    const two = applyCategorySelection({}, ["a", "b"], cats);
    const promoted = applyCategorySelection(two, selectedCategoryIds(two).filter((x) => x !== "a"), cats);
    expect(promoted).toMatchObject({ categoryId: "b", extraCategoryIds: [] });
    const none = applyCategorySelection(promoted, [], cats);
    expect(none.categoryId).toBe("");
    expect(categorySelectionValid(none, cats)).toBe(false);
  });
  it("restores a legacy split transaction and rejects archived extras", () => {
    const editing = { categoryId: "a", extraCategoryIds: ["b"] };
    expect(selectedCategoryIds(editing)).toEqual(["a", "b"]);
    expect(categorySelectionValid(editing, cats)).toBe(true);
    expect(categorySelectionValid(editing, [cats[0]])).toBe(false);
  });
});
