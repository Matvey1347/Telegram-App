import { describe, expect, it } from "vitest";
import { suggestEmoji } from "@consumer-finance/web/lib/emoji-suggest";

describe("suggestEmoji", () => {
  it("maps a diminutive Russian word to fruit", () => {
    expect(suggestEmoji("фруктики")).toBe("🍎");
  });
  it.each([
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
  it("returns null for unknown or empty text so the neutral default stays", () => {
    expect(suggestEmoji("zzqxv")).toBeNull();
    expect(suggestEmoji("   ")).toBeNull();
  });
});
