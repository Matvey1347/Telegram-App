import { describe, expect, it } from "vitest";
import { formatObservedCount, formatViewsInThousands } from "./publication-calendar-metrics";

describe("calendar tile metrics", () => {
  it.each([
    [1200, "1,2 тыс."],
    [7000, "7 тыс."],
    [24000, "24 тыс."],
    [10, "<0,1 тыс."],
  ])("formats %i views", (views, text) => {
    expect(formatViewsInThousands(views).replace(/ /g, " ")).toBe(text);
  });
  it("shows no value when data is absent", () => {
    expect(formatObservedCount(undefined)).toBeNull();
    expect(formatObservedCount(0)).toBe("0");
  });
});
