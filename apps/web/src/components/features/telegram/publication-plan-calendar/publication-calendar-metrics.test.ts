import { describe, expect, it } from "vitest";
import { formatObservedCount, formatViewsInThousands } from "./publication-calendar-metrics";

describe("calendar tile metrics", () => {
  it.each([
    [1200, "1,2 тыс."],
    [7000, "7 тыс."],
    [24000, "24 тыс."],
    [10, "<0,1 тыс."],
  ])("formats %i views", (views, text) => {
    expect(formatViewsInThousands(views, "ru-RU").replace(/ /g, " ")).toBe(text);
  });
  it("follows the interface language", () => {
    expect([10, 1200].map((views) => formatViewsInThousands(views, "en-US"))).toEqual(["<0.1K", "1.2K"]);
    expect(formatObservedCount(0, "ru-RU")).toBe("0");
    expect(formatObservedCount(1200, "en-US")).toBe("1,200");
  });
});
