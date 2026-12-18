import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { DashboardComparisonPeriod } from "@telegram-system/shared";
import {
  conversionDeltaPoints,
  DashboardBotConversion,
  formatConversionPercent,
} from "./dashboard-bot-conversion";

const period = (conversion: number | null, views: number | null = 1000, requests: number | null = 50) =>
  ({ botRequestConversion: { views, requests, conversion } }) as DashboardComparisonPeriod;

describe("bot request conversion", () => {
  it("formats ratio and treats missing data as no value", () => {
    expect(formatConversionPercent(0.05, "en-US")).toBe("5%");
    expect(formatConversionPercent(0, "en-US")).toBe("0%");
    expect(formatConversionPercent(null, "en-US")).toBeNull();
  });

  it("computes delta in percentage points only when both periods have data", () => {
    expect(conversionDeltaPoints({ views: 1, requests: 1, conversion: 0.06 }, { views: 1, requests: 1, conversion: 0.05 })).toBeCloseTo(1);
    expect(conversionDeltaPoints({ views: 1, requests: 1, conversion: 0.06 }, null)).toBeNull();
    expect(conversionDeltaPoints({ views: null, requests: null, conversion: null }, { views: 1, requests: 1, conversion: 0.05 })).toBeNull();
  });

  it("renders a big number with growth versus the previous period", () => {
    render(<DashboardBotConversion periods={[period(0.06, 1000, 60), period(0.05)]} />);
    expect(screen.getByText("6%")).toBeTruthy();
    expect(screen.getByText(/\+1 pp vs previous period/)).toBeTruthy();
  });

  it("shows 'No data' instead of dividing by zero", () => {
    render(<DashboardBotConversion periods={[period(null, null, null), period(0.05)]} />);
    expect(screen.getByText("No data")).toBeTruthy();
  });
});
