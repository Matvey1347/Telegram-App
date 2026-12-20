import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { CampaignPerformanceSparkline } from "./campaign-performance-sparkline";

vi.mock("recharts", () => ({
  Line: () => null,
  LineChart: ({ children }: { children?: ReactNode }) => (
    <div data-testid="line-chart">{children}</div>
  ),
  ResponsiveContainer: ({ children }: { children?: ReactNode }) => (
    <div>{children}</div>
  ),
}));

describe("CampaignPerformanceSparkline", () => {
  it("renders the chart for the given points", () => {
    render(
      <CampaignPerformanceSparkline
        points={[
          { index: 0, value: 1 },
          { index: 1, value: 3 },
        ]}
      />,
    );
    expect(screen.getByTestId("line-chart")).toBeTruthy();
  });
});

describe("campaign-performance-cell bundle boundary", () => {
  it("does not statically import recharts (lazy via next/dynamic)", () => {
    const source = readFileSync(
      join(__dirname, "campaign-performance-cell.tsx"),
      "utf8",
    );
    expect(source).not.toMatch(/from\s+["']recharts["']/);
    expect(source).toMatch(/dynamic\(/);
    expect(source).toMatch(/ssr:\s*false/);
  });
});
