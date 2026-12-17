import { describe, expect, it } from "vitest";
import type { TelegramPublicationPlanCalendarEvent } from "@telegram-system/shared";
import { dealGroupAmount, groupDealEvents } from "./publication-calendar-deal-groups";

const shares = ["12.01", "8.16", "16.89", "17.96", "35.89", "11.35", "23.74"];

function ad(
  id: string,
  adSaleId: string,
  scheduledAt: string,
  placement: string,
  title = "@Dimaa0022",
): TelegramPublicationPlanCalendarEvent {
  return {
    id, channelId: `ch-${id}`, scheduledAt, title, kind: "AD", slotId: null, adSaleId,
    dealAmount: { amount: "126", currency: "UAH" },
    placementAmount: { amount: placement, currency: "UAH" },
  };
}

describe("groupDealEvents", () => {
  it("collapses 7 placements of one deal in one slot into one tile worth the whole deal", () => {
    const events = shares.map((share, i) => ad(`p${i}`, "sale-1", "2026-12-16T16:30:00.000Z", share));
    const groups = groupDealEvents(events);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toHaveLength(7);
    expect(dealGroupAmount(groups[0])).toEqual({ money: { amount: "126", currency: "UAH" }, partial: false });
  });

  it("keeps one tile per slot when a deal is placed at different times, marked as a part", () => {
    const groups = groupDealEvents([
      ad("a", "sale-1", "2026-12-16T16:30:00.000Z", "50"),
      ad("b", "sale-1", "2026-12-16T16:30:00.000Z", "26"),
      ad("c", "sale-1", "2026-12-17T10:00:00.000Z", "50"),
    ]);
    expect(groups.map((group) => group.length)).toEqual([2, 1]);
    expect(dealGroupAmount(groups[0])).toEqual({ money: { amount: "76", currency: "UAH" }, partial: true });
  });

  it("leaves a single-channel deal unchanged", () => {
    const only = { ...ad("a", "sale-1", "2026-12-16T16:30:00.000Z", "126") };
    const [group] = groupDealEvents([only]);
    expect(group).toEqual([only]);
    expect(dealGroupAmount(group)).toEqual({ money: { amount: "126", currency: "UAH" }, partial: false });
  });

  it("does not merge different deals of the same client or non-ad events", () => {
    const vp: TelegramPublicationPlanCalendarEvent = {
      id: "vp", channelId: "c", scheduledAt: "2026-12-16T16:30:00.000Z", title: "VP", kind: "VP", slotId: null,
    };
    const groups = groupDealEvents([
      ad("a", "sale-1", "2026-12-16T16:30:00.000Z", "10"),
      ad("b", "sale-2", "2026-12-16T16:30:00.000Z", "10"),
      vp,
    ]);
    expect(groups).toHaveLength(3);
  });
});
