import { describe, expect, it } from "vitest";
import type { TelegramAdSale, TelegramDashboardCalendar } from "@telegram-system/shared";
import { busyTimes, placementOverlap } from "./placement-overlap";

const at = (time: string) => Date.parse(`2030-03-01T${time}:00.000Z`);
const ad = (id: string, adSaleId: string, time: string, topMinutes: number | null, extra = {}) => ({
  id, channelId: "c", adSaleId, title: id, scheduledAt: new Date(at(time)).toISOString(), publishedAt: null, deletedAt: null, topMinutes, ...extra,
});
const post = (id: string, kind: string, time: string, managedPostId: string | null) => ({ id, channelId: "c", title: id, kind, status: "SCHEDULED", at: new Date(at(time)).toISOString(), managedPostId });
const sale = { id: "own", placements: [{ managedPostId: "mine" }] } as unknown as TelegramAdSale;
const busy = busyTimes({
  placements: [ad("mine", "own", "12:00", 60), ad("other", "b", "10:00", 60), ad("gone", "b", "15:00", 60, { deletedAt: "2030-03-01T15:10:00.000Z" })],
  publications: [post("own post", "CONTENT", "12:00", "mine"), { ...post("ad post", "AD", "10:00", "x"), id: "other" }, post("news", "CONTENT", "13:00", "n")],
  carriedTops: [],
} as unknown as TelegramDashboardCalendar, sale, "2030-02-27T00:00:00.000Z");
const conflict = (time: string, topMinutes: number | null, channelId = "c") => placementOverlap({ channelId, at: at(time), topMinutes }, busy)?.title;

describe("placement overlap", () => {
  it("counts other deals' ads and posts, never the deal's own or a deleted one", () => {
    expect(busy.map((item) => item.title)).toEqual(["other", "news"]);
  });

  it("finds the same minute, a post inside the time on top and an ad still on top", () => {
    expect(conflict("10:00", null)).toBe("other");
    expect(conflict("10:59", 60)).toBe("other");
    expect(conflict("09:30", 60)).toBe("other");
    expect(conflict("12:30", 60)).toBe("news");
  });

  it("counts an advertising post without a deal and names the same minute first", () => {
    const lone = busyTimes({ placements: [ad("early", "b", "09:30", 60)], publications: [post("lone ad", "AD", "10:00", "z")] } as unknown as TelegramDashboardCalendar, sale, "2030-02-27T00:00:00.000Z");
    expect(placementOverlap({ channelId: "c", at: at("10:00"), topMinutes: 60 }, lone)).toMatchObject({ title: "lone ad", same: true });
    expect(placementOverlap({ channelId: "c", at: at("09:45"), topMinutes: 60 }, lone)).toMatchObject({ title: "early", same: false });
  });

  it("lets the next post go out exactly when the top ends, and other channels at any time", () => {
    expect(conflict("11:00", 60)).toBeUndefined();
    expect(conflict("12:00", 60)).toBeUndefined();
    expect(conflict("09:00", 60)).toBeUndefined();
    expect(conflict("10:00", 60, "another")).toBeUndefined();
  });
});
