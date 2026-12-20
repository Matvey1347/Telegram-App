import { describe, expect, it } from "vitest";
import type { DashboardComparison } from "@telegram-system/shared";
import { MAIN_SCORE, scoreChannels } from "./dashboard-channel-score";

type M = Partial<
  DashboardComparison["periods"][number]["channels"][number]["metrics"]
>;
const metrics = (m: M) => ({
  earned: null,
  unsubscribed: null,
  reach24: null,
  reach48: null,
  reach72: null,
  requestPrice: 1,
  breakEvenInvestment: null,
  ...m,
});
function data(
  current: Record<string, M>,
  previous: Record<string, M>,
  start: Record<string, number | null>,
): DashboardComparison {
  const period = (rows: Record<string, M>) => ({
    from: "",
    to: "",
    overall: metrics({}),
    sales: null,
    channels: Object.entries(rows).map(([id, m]) => ({
      id,
      title: id,
      photoUrl: null,
      metrics: metrics(m),
    })),
  });
  return {
    currency: "UAH",
    periods: [period(current), period(previous)],
    postcardTheory: {
      selected: {
        from: "",
        to: "",
        channels: Object.entries(start).map(([id, startSubscribers]) => ({
          id,
          startSubscribers,
        })),
      },
      months: [],
    },
  } as unknown as DashboardComparison;
}

describe("scoreChannels", () => {
  it("does not rank missing subscriber movement as the worst channel", () => {
    const d = data({ known: { unsubscribed: -20, reach72: 100 }, missing: { reach72: 50 } }, { known: { reach72: 100 }, missing: { reach72: 100 } }, { known: 1000, missing: 1000 });
    const rows = scoreChannels(d);
    expect(rows.find((row) => row.id === "missing")).toMatchObject({ score: null, rank: null });
    expect(rows.find((row) => row.id === "missing")?.raw.viewsChange).toBe(-0.5);
  });
  it("ranks the smaller audience below the larger one when other inputs are equal", () => {
    const d = data({ postcards: { unsubscribed: 0 }, women: { unsubscribed: 0 } }, {}, {});
    Object.assign(d.periods[0].channels[0], { ratingInputs: { cpm: 100, targetCpa: null, subscribers: 8500 } });
    Object.assign(d.periods[0].channels[1], { ratingInputs: { cpm: 100, targetCpa: null, subscribers: 23100 } });
    expect(scoreChannels(d).map((row) => row.id)).toEqual(["women", "postcards"]);
  });
  it("includes placement CPM, request price versus target and estimated capacity in the score", () => {
    const d = data(
      { postcards: { requestPrice: 9, unsubscribed: 0 }, women: { requestPrice: 9, unsubscribed: 0 } },
      {},
      {},
    );
    Object.assign(d.periods[0].channels[0], {
      ratingInputs: { cpm: 100, targetCpa: 5, subscribers: 8500 },
    });
    Object.assign(d.periods[0].channels[1], {
      ratingInputs: { cpm: 220, targetCpa: 9, subscribers: 23100 },
    });
    const rows = scoreChannels(d);
    const postcards = rows.find((r) => r.id === "postcards")!;
    const women = rows.find((r) => r.id === "women")!;
    expect(women.score!).toBeGreaterThan(postcards.score!);
    expect(postcards.parts.placement).toBeGreaterThan(women.parts.placement!);
    expect(postcards.parts.capacity).toBeLessThan(women.parts.capacity!);
    expect(postcards.parts.cpa).toBeLessThan(women.parts.cpa!);
  });
  it("prefers the channel's measured request price over the dashboard-wide one", () => {
    const d = data(
      { postcards: { requestPrice: 9, unsubscribed: 0 }, women: { requestPrice: 9, unsubscribed: 0 } },
      {},
      {},
    );
    Object.assign(d.periods[0].channels[0], {
      ratingInputs: { cpm: null, targetCpa: 5, subscribers: null },
      actualRequestPrice: 5,
    });
    Object.assign(d.periods[0].channels[1], {
      ratingInputs: { cpm: null, targetCpa: 5, subscribers: null },
    });
    const rows = scoreChannels(d);
    const measured = rows.find((r) => r.id === "postcards")!;
    const fallback = rows.find((r) => r.id === "women")!;
    expect(measured.parts.cpa).toBe(100);
    expect(measured.raw.actualRequestPrice).toBe(5);
    expect(fallback.parts.cpa).toBeCloseTo(55.56, 1);
    expect(fallback.raw.actualRequestPrice).toBeNull();
  });
  const good: M = {
    reach72: 150,
    earned: 300,
    unsubscribed: -10,
    breakEvenInvestment: 50,
  };
  const bad: M = {
    reach72: 50,
    earned: 20,
    unsubscribed: -200,
    breakEvenInvestment: 400,
  };
  const before: M = { reach72: 100 };

  it("scores 0-100 with documented weights and marks best and worst", () => {
    const rows = scoreChannels(
      data(
        { good, bad },
        { good: before, bad: before },
        { good: 1000, bad: 1000 },
      ),
    );
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(byId.good.parts).toMatchObject({
      views: 100,
      payback: 100,
      unsub: 95,
      price: 87.5,
    });
    expect(byId.good.score).toBe(97);
    expect(byId.bad.parts).toMatchObject({ views: 0, unsub: 0, price: 0 });
    expect(byId.bad.score).toBe(1);
    expect([byId.good.rank, byId.bad.rank]).toEqual(["best", "worst"]);
    expect([byId.good.klass, byId.bad.klass]).toEqual(["main", "overflow"]);
    expect(rows.map((r) => r.id)).toEqual(["good", "bad"]);
    expect(byId.good.score).toBeGreaterThanOrEqual(MAIN_SCORE);
  });

  it("does not rank channels with views but no subscriber data", () => {
    const rows = scoreChannels(
      data(
        { a: { reach72: 150 }, b: { reach72: 100 } },
        { a: before, b: before },
        {},
      ),
    );
    expect(rows.map((r) => [r.id, r.score])).toEqual([
      ["a", null],
      ["b", null],
    ]);
  });

  it("scores from two parts and lists unscored channels last with no class", () => {
    const rows = scoreChannels(
      data(
        {
          a: { reach72: 100, earned: 90, breakEvenInvestment: 30, unsubscribed: 0 },
          b: {},
          c: { reach72: 100, unsubscribed: 0 },
        },
        { a: before, b: before, c: before },
        {},
      ),
    );
    expect(rows.map((r) => [r.id, r.score])).toEqual([
      ["a", 75],
      ["c", 50],
      ["b", null],
    ]);
    expect(rows[2]).toMatchObject({ klass: null, rank: null });
  });

  describe("sparse history fallback (estimate)", () => {
    it("marks an opening subscriber count from an approximate snapshot", () => {
      const d = data({ a: { unsubscribed: -10 } }, {}, {});
      d.periods[0].channels[0].estimate = {
        startSubscribers: 1000, left: 10, joined: 0,
        observedDays: 7, totalDays: 7, reach: null,
      };
      expect(scoreChannels(d)[0]).toMatchObject({
        parts: { unsub: 95 },
        estimated: expect.arrayContaining(["unsub"]),
      });
    });
    const withEstimate = (
      current: M,
      est: Record<string, unknown>,
      prevEst: Record<string, unknown> | null,
      start: number | null = null,
    ) => {
      const d = data({ a: current }, { a: {} }, { a: start });
      d.periods[0].channels[0].estimate = est as never;
      if (prevEst) d.periods[1].channels[0].estimate = prevEst as never;
      return scoreChannels(d)[0];
    };
    const est = {
      startSubscribers: 1000,
      left: null,
      joined: null,
      observedDays: 0,
      totalDays: 30,
      reach: null,
    };

    it("views come from the wide-window reach when 24/48/72h samples are missing", () => {
      const row = withEstimate(
        {},
        { ...est, reach: 150 },
        { ...est, reach: 100 },
      );
      expect(row.raw.viewsChange).toBe(0.5);
      expect(row.parts.views).toBe(100);
      expect(row.estimated).toContain("views");
    });

    it("unsubscribes come from observed days scaled to the period and the history start", () => {
      const row = withEstimate({}, { ...est, left: 50, joined: 10 }, null);
      expect(row.raw.unsubShare).toBe(0.05);
      expect(row.parts.unsub).toBe(75);
      expect(row.estimated).toContain("unsub");
    });

    it("payback and price use the estimated net loss at the dashboard request price", () => {
      const row = withEstimate(
        { earned: 120, requestPrice: 2 },
        { ...est, left: 50, joined: 10 },
        null,
      );
      expect(row.raw.costPer1000).toBe(80);
      expect(row.raw.payback).toBe(1.5);
      expect(row.estimated).toEqual(
        expect.arrayContaining(["payback", "price"]),
      );
    });

    it("does not assume zero joins when the observed join count is unknown", () => {
      const row = withEstimate(
        { earned: 120, requestPrice: 2 },
        { ...est, left: 50, joined: null },
        null,
      );
      expect(row.raw.payback).toBeNull();
      expect(row.raw.costPer1000).toBeNull();
    });

    it("opening subscribers fall back to the nearest snapshot", () => {
      const row = withEstimate({ unsubscribed: -20 }, est, null);
      expect(row.raw.unsubShare).toBe(0.02);
      expect(row.estimated).toContain("unsub");
    });

    it("strict metrics win over the estimate", () => {
      const row = withEstimate(
        { unsubscribed: -10, breakEvenInvestment: 5 },
        { ...est, left: 500 },
        null,
        1000,
      );
      expect(row.raw.unsubShare).toBe(0.01);
      expect(row.estimated).toEqual([]);
    });
  });

  it("is empty without periods and gives no best/worst for equal scores", () => {
    expect(
      scoreChannels({ periods: [] } as unknown as DashboardComparison),
    ).toEqual([]);
    const equal = scoreChannels(
      data(
        { a: good, b: good },
        { a: before, b: before },
        { a: 1000, b: 1000 },
      ),
    );
    expect(equal.every((r) => r.rank === null)).toBe(true);
  });
});
