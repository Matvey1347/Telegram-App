import { describe, expect, it } from "vitest";
import { suggestEmoji } from "@consumer-finance/web/lib/emoji-suggest";

describe("suggestEmoji", () => {
  it("maps a diminutive Russian word to fruit", () => {
    expect(suggestEmoji("фруктики")).toBe("🍎");
  });
  it.each([
    ["owoce", "🍎"],
    ["frutas", "🍎"],
    ["果物", "🍎"],
    ["قهوة", "☕"],
    ["कॉफ़ी", "☕"],
    ["ผัก", "🥦"],
    ["Кава з собою", "☕"],
    ["Таксі додому", "🚕"],
    ["Netflix", "🔁"],
    ["pizza", "🍕"],
  ])("recognises %s in any supported language", (text, emoji) => {
    expect(suggestEmoji(text)).toBe(emoji);
  });
  it("does not match short stems inside longer words (card is not car)", () => {
    expect(suggestEmoji("Daily card")).toBe("💳");
  });
  it.each([
    ["Автобус", "🚌"], ["Картошка", null], ["Виноград", null], ["Морепродукты", null],
    ["Улюблена кава", "☕"], ["Светлана", null], ["Workout", "🏋️"], ["Booking", null],
    ["Homework", null], ["Піца", "🍕"], ["Діти", "👶"], ["Игры", "🎬"],
    ["Кав’ярня", "☕"], ["Ice cream", "🍨"],
  ])("handles %s without false positives", (text, emoji) => {
    expect(suggestEmoji(text as string)).toBe(emoji);
  });
  it("returns null for unknown or empty text so the neutral default stays", () => {
    expect(suggestEmoji("zzqxv")).toBeNull();
    expect(suggestEmoji("   ")).toBeNull();
  });
});
