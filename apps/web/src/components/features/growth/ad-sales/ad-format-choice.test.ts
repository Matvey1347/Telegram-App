import type { TelegramAdProduct } from "@telegram-system/shared";
import { describe, expect, it } from "vitest";
import { adFormatRequest, chosenFormatId, pickFormat, placementFormatId, withLongTopFormats } from "./ad-format-choice";

const product = (id: string, name: string, topDurationMinutes = 60) =>
  ({ id, name, topDurationMinutes, defaultFixedPrice: "500" }) as TelegramAdProduct;
const { news } = withLongTopFormats({ news: [product("d", "1/24"), product("t", "1/48"), product("w", "Weekend", 120)] });
const sold = (telegramAdProductId: string | null, topDurationMinutesSnapshot: number, feedDurationHoursSnapshot = 48) =>
  ({ telegramAdProductId, topDurationMinutesSnapshot, feedDurationHoursSnapshot, isPermanentSnapshot: false });

describe("choosing 2/48", () => {
  it("offers it next to 1/48 at the same price and never first", () => {
    expect(news.map((item) => item.name)).toEqual(["1/24", "1/48", "2/48", "Weekend"]);
    expect(news[2]).toMatchObject({ topDurationMinutes: 120, defaultFixedPrice: "500" });
    expect(withLongTopFormats({ a: [product("t", "1/48")], b: [product("d", "1/24")] })).toMatchObject({
      a: [{ name: "1/48" }, { name: "2/48" }], b: [{ name: "1/24" }] });
  });

  it("asks the server for the channel's 1/48 with two hours on top", () => {
    expect(adFormatRequest(news[2].id)).toEqual({ telegramAdProductId: "t", topDurationMinutes: 120 });
    expect(adFormatRequest("t")).toEqual({ telegramAdProductId: "t" });
    expect(adFormatRequest("")).toEqual({ telegramAdProductId: null });
  });

  it("moves a sold placement between 2/48 and 1/48", () => {
    const long = sold("t", 120);
    expect(chosenFormatId(placementFormatId(long), news)).toBe(news[2].id);
    expect(adFormatRequest(pickFormat(long, "t", news), long)).toEqual({ telegramAdProductId: "t", topDurationMinutes: 60 });
    expect(pickFormat(long, news[2].id, news)).toBe(placementFormatId(long));
    expect(adFormatRequest("d", long)).toEqual({ telegramAdProductId: "d" });
  });

  it("does not mistake a channel's own two-hour format for 2/48", () => {
    const weekend = sold("w", 120);
    expect(chosenFormatId(placementFormatId(weekend), news)).toBe("w");
    // Choosing it again is no edit.
    expect(pickFormat(weekend, "w", news)).toBe(placementFormatId(weekend));
  });
});
