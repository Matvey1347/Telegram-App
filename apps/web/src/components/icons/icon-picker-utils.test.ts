import { describe, expect, it } from "vitest";
import {
  RECENT_KEY,
  RECENT_LIMIT,
  loadRecentIcons,
  matchesRecentSaved,
  selectableSavedIcon,
  stripExtension,
} from "./icon-picker-utils";

describe("icon-picker-utils", () => {
  it("strips only the last extension", () => {
    expect(stripExtension("logo.final.png")).toBe("logo.final");
    expect(stripExtension("logo")).toBe("logo");
  });

  it("loads recent icons capped to the limit and tolerates bad storage", () => {
    const items = Array.from({ length: RECENT_LIMIT + 3 }, (_, i) => ({
      kind: "standard",
      emoji: String(i),
    }));
    localStorage.setItem(RECENT_KEY, JSON.stringify(items));
    expect(loadRecentIcons()).toHaveLength(RECENT_LIMIT);
    localStorage.setItem(RECENT_KEY, "{bad");
    expect(loadRecentIcons()).toEqual([]);
    localStorage.removeItem(RECENT_KEY);
  });

  it("selects saved icons by type and premium emoji marker", () => {
    expect(selectableSavedIcon({ type: "image" } as never, true)).toBe(true);
    expect(selectableSavedIcon({ type: "image" } as never, false)).toBe(false);
    expect(
      selectableSavedIcon({ type: "emoji", emoji: "tg://emoji?id=1" } as never, false),
    ).toBe(true);
    expect(matchesRecentSaved({ icon: { name: "Star" } } as never, "sta")).toBe(true);
  });
});
