import { expect, it } from "vitest";
import { crossPromotionPlacement } from "./cross-promotion-placement";

const base = {
  channelId: "c1", date: "2026-07-01", time: "12:00", timezone: "Europe/Warsaw",
  settings: { formatIds: { c1: "f1" }, times: {}, dates: {} } as never,
  products: { c1: [{ id: "f1", deleteAfterHours: 24, estimatedViews: 900 }] } as never,
};

it("counts the end of display from the channel's own time", () => {
  expect(crossPromotionPlacement(base)).toEqual({
    telegramChannelId: "c1", telegramAdProductId: "f1", expectedViews: 900,
    scheduledAt: "2026-07-01T10:00:00.000Z", deleteAt: "2026-07-02T10:00:00.000Z",
  });
  const own = { formatIds: {}, times: { c1: "15:30" }, dates: { c1: "2026-07-03" } } as never;
  expect(crossPromotionPlacement({ ...base, settings: own })).toMatchObject({ scheduledAt: "2026-07-03T13:30:00.000Z", telegramAdProductId: null });
});

it("sends an empty time while the date is not chosen", () => {
  expect(crossPromotionPlacement({ ...base, date: "" })).toMatchObject({ scheduledAt: "", deleteAt: null });
});
