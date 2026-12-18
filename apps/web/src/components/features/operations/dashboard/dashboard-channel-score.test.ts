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

  it("drops missing parts and renormalises weights", () => {
    const [row] = scoreChannels(
      data(
        { a: { reach72: 150 }, b: { reach72: 100 } },
        { a: before, b: before },
        {},
      ),
    );
    expect(row.score).toBeNull();
  });

  it("scores from two parts and lists unscored channels last without rank", () => {
    const rows = scoreChannels(
      data(
        {
          a: { reach72: 100, earned: 90, breakEvenInvestment: 30 },
          b: { reach72: 100 },
          c: {},
        },
        { a: before, b: before, c: before },
        {},
      ),
    );
    expect(rows[0]).toMatchObject({ id: "a", score: 75, rank: null });
    expect(rows.slice(1).every((r) => r.score == null && r.klass == null)).toBe(
      true,
    );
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
