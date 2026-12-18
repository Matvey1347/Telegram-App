import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { RetentionPanel } from "./ad-campaign-retention-panel";

describe("RetentionPanel", () => {
  it("shows rate and counts per milestone, dash when nobody is eligible", () => {
    render(
      <RetentionPanel
        data={{
          joined: 10,
          retention: [
            { days: 1, eligible: 10, retained: 9, rate: 0.9 },
            { days: 7, eligible: 4, retained: 3, rate: 0.75 },
            { days: 30, eligible: 0, retained: 0, rate: null },
          ],
        }}
      />,
    );
    expect(screen.getByText("90.0%")).toBeTruthy();
    expect(screen.getByText("9 of 10")).toBeTruthy();
    expect(screen.getByText("75.0%")).toBeTruthy();
    expect(screen.getByText("-")).toBeTruthy();
    expect(screen.getByText("Joined via campaign links: 10")).toBeTruthy();
  });
});
