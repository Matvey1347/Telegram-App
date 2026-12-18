import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { DashboardComparisonPeriod } from "@telegram-system/shared";
import {
  conversionDeltaPoints,
  DashboardBotConversion,
  formatConversionPercent,
} from "./dashboard-bot-conversion";

const period = (conversion: number | null, total = 1000, bot = 50, since: string | null = null) =>
  ({ botRequestConversion: { total, bot, conversion, since } }) as DashboardComparisonPeriod;
const stat = (conversion: number | null, total = 1000, bot = 50) => ({ total, bot, conversion, since: null });

describe("bot request conversion", () => {
  it("formats ratio and treats missing data as no value", () => {
    expect(formatConversionPercent(0.05, "en-US")).toBe("5%");
    expect(formatConversionPercent(0, "en-US")).toBe("0%");
    expect(formatConversionPercent(null, "en-US")).toBeNull();
  });

  it("computes delta in percentage points only when both periods have data", () => {
    expect(conversionDeltaPoints(stat(0.06), stat(0.05))).toBeCloseTo(1);
    expect(conversionDeltaPoints(stat(0.06), null)).toBeNull();
    expect(conversionDeltaPoints(stat(null, 0, 0), stat(0.05))).toBeNull();
  });

  it("renders a big number with growth versus the previous period", () => {
    render(<DashboardBotConversion periods={[period(0.4, 1000, 400), period(0.39)]} />);
    expect(screen.getByText("40%")).toBeTruthy();
    expect(screen.getByText(/400 of 1,000 requests came through the bot/)).toBeTruthy();
    expect(screen.getByText(/\+1 pp vs previous period/)).toBeTruthy();
  });

  it("shows 'No data' only when the period had no requests", () => {
    render(<DashboardBotConversion periods={[period(null, 0, 0), period(0.05)]} />);
    expect(screen.getByText("No data")).toBeTruthy();
    expect(screen.getByText(/No join requests in the selected period/)).toBeTruthy();
  });

  it("states the date the data starts when history is incomplete", () => {
    render(<DashboardBotConversion periods={[period(0.4, 1000, 400, "2026-12-12"), period(null, 0, 0)]} />);
    expect(screen.getByText(/Data since 2026-12-12/)).toBeTruthy();
  });
});
