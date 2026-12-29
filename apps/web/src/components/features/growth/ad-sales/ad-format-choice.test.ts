import { describe, expect, it } from "vitest";
import type { TelegramAdProduct } from "@telegram-system/shared";
import { adFormatRequest, chosenFormatId, formatLabel, pickFormat, placementFormatId, withEveryFeed } from "./ad-format-choice";

const product = (id: string, name: string, extra: Partial<TelegramAdProduct> = {}) => ({ id, name, currency: "UAH", topDurationMinutes: 60, ...extra }) as TelegramAdProduct;
const sold = (telegramAdProductId: string | null, feedDurationHoursSnapshot: number | null = 48, isPermanentSnapshot = false) =>
  ({ telegramAdProductId, feedDurationHoursSnapshot, isPermanentSnapshot });

describe("formats of a sale", () => {
  it("offers an inactive channel format as a feed without a product or price", () => {
    const formats = withEveryFeed({ a: [product("a72", "1/72", { isActive: false, defaultFixedPrice: "42" })] }, () => "USD").a;
    const option = formats.find((item) => item.name === "1/72");
    expect(option).toMatchObject({ id: "feed:72", defaultFixedPrice: null });
    expect(adFormatRequest(option?.id, 180)).toEqual({ telegramAdProductId: null, feedDurationHours: 72, topDurationMinutes: 180 });
  });
  it("offers 24, 48, 72 hours and no auto-delete in every channel, after the channel's own formats", () => {
    const formats = withEveryFeed({ a: [product("a24", "1/24"), product("w", "Weekend")], b: [] }, () => "USD", ["c"]);
    expect(formats.a.map((item) => [item.id, item.name])).toEqual([["a24", "1/24"], ["w", "Weekend"], ["feed:48", "1/48"], ["feed:72", "1/72"], ["feed:permanent", "No auto-delete"]]);
    expect(formats.b.map((item) => item.name)).toEqual(["1/24", "1/48", "1/72", "No auto-delete"]);
    expect(formats.c).toHaveLength(4);
    // A feed without a format has no price of its own, one hour on top and the channel's currency.
    expect(formats.a[2]).toMatchObject({ topDurationMinutes: 60, feedDurationHours: 48, deleteAfterHours: 48, isPermanent: false, defaultFixedPrice: null, currency: "UAH" });
    expect(formats.b[3]).toMatchObject({ feedDurationHours: null, isPermanent: true, currency: "USD" });
  });

  it.each([
    ["a48", undefined, { telegramAdProductId: "a48" }],
    ["a48", 120, { telegramAdProductId: "a48", topDurationMinutes: 120 }],
    ["feed:72", 180, { telegramAdProductId: null, feedDurationHours: 72, topDurationMinutes: 180 }],
    ["feed:permanent", undefined, { telegramAdProductId: null, isPermanent: true }],
    ["", 60, { telegramAdProductId: null, topDurationMinutes: 60 }],
    [undefined, null, { telegramAdProductId: null }],
  ])("sends %s with %s minutes on top as %j", (id, top, request) => expect(adFormatRequest(id, top)).toEqual(request));

  it("names a deal without a format of the channel by its feed", () => {
    expect(placementFormatId(sold("a48"))).toBe("a48");
    expect(placementFormatId(sold(null, 48))).toBe("feed:48");
    expect(placementFormatId(sold(null, null, true))).toBe("feed:permanent");
    expect(placementFormatId(sold(null, null))).toBe("");
  });

  it("shows a feed sold before the channel had a format for it as that format, and keeps it when chosen again", () => {
    const products = withEveryFeed({ a: [product("a48", "1/48")] }, () => "USD").a;
    expect(chosenFormatId("feed:48", products)).toBe("a48");
    expect(chosenFormatId("feed:72", products)).toBe("feed:72");
    expect(pickFormat(sold(null, 48), "a48", products)).toBe("feed:48");
    expect(pickFormat(sold(null, 48), "feed:72", products)).toBe("feed:72");
  });

  it.each([["1/48", 120, "2/48"], ["1/24", 180, "3/24"], ["1/72", 60, "1/72"], ["1/48", 90, "90m/48"], ["1/48", undefined, "1/48"], ["Weekend", 120, "Weekend"], ["No auto-delete", 120, "No auto-delete"]])(
    "reads %s with %s minutes on top as %s", (name, top, label) => expect(formatLabel(name, top)).toBe(label));
});
