import { describe, expect, it } from "vitest";
import type { TelegramPublicationPlanCalendarEvent } from "@telegram-system/shared";
import { layoutVpStrips, splitVpStripEvents } from "./publication-calendar-vp-strips";

const week = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"];
let n = 0;
function vp(plan: string, at: string, index: number, count: number, channelId = "c1", views = 2400): TelegramPublicationPlanCalendarEvent {
  return {
    id: `e${++n}`, channelId, scheduledAt: at, title: `VP ${plan}`, kind: "VP", slotId: null,
    crossPromotionPlanId: plan, crossPromotionDay: { index, count }, observedViews: views,
  };
}

describe("layoutVpStrips", () => {
  it("stretches one VP over its days, one strip for several channels", () => {
    const events = [
      vp("a", "2026-12-15T10:00:00Z", 1, 3), vp("a", "2026-12-15T10:00:00Z", 1, 3, "c2"),
      vp("a", "2026-12-16T10:00:00Z", 2, 3), vp("a", "2026-12-17T10:00:00Z", 3, 3),
    ];
    const strips = layoutVpStrips(events, week, "Europe/Kyiv");
    expect(strips).toHaveLength(1);
    expect(strips[0]).toMatchObject({ startColumn: 2, endColumn: 4, row: 1, continuesBefore: false, continuesAfter: false, views: 2400 });
    expect(strips[0].events.map((e) => e.channelId)).toEqual(["c1", "c2"]);
  });

  it("clips at the week edge and shows continuation arrows", () => {
    const events = [vp("a", "2026-12-20T10:00:00Z", 2, 4), vp("b", "2026-12-14T10:00:00Z", 3, 3)];
    const [a, b] = layoutVpStrips(events, week, "Europe/Kyiv").sort((x, y) => x.planKey.localeCompare(y.planKey));
    expect(a).toMatchObject({ startColumn: 7, endColumn: 7, continuesBefore: true, continuesAfter: true });
    expect(b).toMatchObject({ startColumn: 1, continuesBefore: true, continuesAfter: false });
  });

  it("puts overlapping VPs on separate rows and reuses a row when free", () => {
    const events = [
      vp("a", "2026-12-14T10:00:00Z", 1, 2), vp("a", "2026-12-15T10:00:00Z", 2, 2),
      vp("b", "2026-12-15T12:00:00Z", 1, 2), vp("b", "2026-12-16T12:00:00Z", 2, 2),
      vp("c", "2026-12-17T10:00:00Z", 1, 2), vp("c", "2026-12-18T10:00:00Z", 2, 2),
    ];
    const rows = Object.fromEntries(layoutVpStrips(events, week, "Europe/Kyiv").map((s) => [s.planKey, s.row]));
    expect(rows).toEqual({ a: 1, b: 2, c: 1 });
  });

  it("uses workspace-local days, not UTC (late evening belongs to the next local day)", () => {
    const events = [vp("a", "2026-12-15T23:30:00Z", 1, 2)]; // 01:30 on the 16th in Kyiv
    expect(layoutVpStrips(events, week, "Europe/Kyiv")[0].startColumn).toBe(3);
    expect(layoutVpStrips(events, week, "UTC")[0].startColumn).toBe(2);
  });

  it("keeps the local day across a DST change (Kyiv, 2026-03-29)", () => {
    const dstWeek = ["2026-03-23", "2026-03-24", "2026-03-25", "2026-03-26", "2026-03-27", "2026-03-28", "2026-03-29"];
    const events = [vp("a", "2026-03-28T22:30:00Z", 1, 2), vp("a", "2026-03-29T21:30:00Z", 2, 2)];
    // 00:30 EET on the 29th; 00:30 EEST on the 30th (outside this week).
    const [strip] = layoutVpStrips(events, dstWeek, "Europe/Kyiv");
    expect(strip).toMatchObject({ startColumn: 7, endColumn: 7, continuesAfter: true });
  });

  it("ignores VPs outside the week", () => {
    expect(layoutVpStrips([vp("a", "2026-12-25T10:00:00Z", 1, 2)], week, "Europe/Kyiv")).toEqual([]);
  });
});

describe("splitVpStripEvents", () => {
  it("strips every multi-day VP placement; single-day and colliding ones are tiles", () => {
    const multi = vp("a", "2026-12-15T10:00:00Z", 1, 2);
    const single = vp("s", "2026-12-15T11:00:00Z", 1, 1);
    const c1 = vp("x", "2026-12-16T10:00:00Z", 2, 2);
    const c2 = vp("y", "2026-12-16T10:00:00Z", 1, 1);
    const { stripEvents, tileEvents } = splitVpStripEvents([multi, single, c1, c2]);
    expect(stripEvents).toEqual([multi, c1]);
    expect(tileEvents).toEqual([single, c1, c2]);
  });

  it("a colliding day does not shrink the strip range", () => {
    const d1 = vp("x", "2026-12-15T10:00:00Z", 1, 3);
    const d2 = vp("x", "2026-12-16T10:00:00Z", 2, 3);
    const d3 = vp("x", "2026-12-17T10:00:00Z", 3, 3);
    const other = vp("y", "2026-12-16T10:00:00Z", 1, 1);
    const { stripEvents } = splitVpStripEvents([d1, d2, d3, other]);
    expect(layoutVpStrips(stripEvents, week, "Europe/Kyiv")[0]).toMatchObject({ startColumn: 2, endColumn: 4, continuesAfter: false });
  });
});
