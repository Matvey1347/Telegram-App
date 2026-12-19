import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { DashboardComparison as Data } from "@telegram-system/shared";
import { DashboardComparison } from "./dashboard-comparison";
import {
  METRIC_GOOD_DIRECTION,
  deltaTone,
  toneClass,
} from "./dashboard-metric-direction";

describe("deltaTone", () => {
  it("higher-is-better metric: growth good, fall bad", () => {
    expect(deltaTone("earned", 5)).toBe("good");
    expect(deltaTone("earned", -5)).toBe("bad");
    expect(deltaTone("reach24", 1)).toBe("good");
  });
  it("lower-is-better metric: growth of price bad, fall good", () => {
    expect(deltaTone("requestPrice", 5)).toBe("bad");
    expect(deltaTone("requestPrice", -5)).toBe("good");
    expect(deltaTone("breakEvenInvestment", 5)).toBe("bad");
  });
  it("unsubscribes are stored non-positive: fewer departures is good", () => {
    expect(METRIC_GOOD_DIRECTION.unsubscribed).toBe("up");
    expect(deltaTone("unsubscribed", 3)).toBe("good");
    expect(deltaTone("unsubscribed", -3)).toBe("bad");
  });
  it("zero change is neutral for both kinds", () => {
    expect(deltaTone("earned", 0)).toBe("neutral");
    expect(deltaTone("requestPrice", 0)).toBe("neutral");
  });
  it("maps tones to distinct classes", () => {
    expect(toneClass("good")).toContain("emerald");
    expect(toneClass("bad")).toContain("rose");
    expect(toneClass("neutral")).toContain("neutral");
  });
});

const m = (earned: number, requestPrice: number) => ({
  earned,
  unsubscribed: null,
  reach24: null,
  reach48: null,
  reach72: null,
  requestPrice,
  breakEvenInvestment: null,
});
const period = (from: string, earned: number, price: number) => ({
  from,
  to: from,
  overall: m(earned, price),
  channels: [],
  sales: null,
});

describe("comparison table colours", () => {
  it("colours deltas by direction and keeps arrows", () => {
    const data = {
      currency: "USD",
      periods: [period("2026-03-01", 20, 5), period("2026-02-01", 10, 3), period("2026-01-01", 10, 3)],
    } as unknown as Data;
    render(<DashboardComparison data={data} onSavePrice={async (p) => p} />);
    const earned = screen.getByTestId("delta-earned-0");
    const price = screen.getByTestId("delta-requestPrice-0");
    expect(earned.className).toContain("emerald");
    expect(price.className).toContain("rose");
    expect(earned.querySelector("svg")).toBeTruthy();
    expect(price.querySelector("svg")).toBeTruthy();
    expect(screen.getByTestId("delta-earned-1").className).toContain("neutral");
    expect(price.getAttribute("title")).toMatch(/lower is better/i);
  });
});
