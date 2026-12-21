import { describe, expect, it } from "vitest";
import { formatDashboardDate } from "./dashboard-period";

describe("dashboard day keys", () => {
  it("uses the workspace timezone when today crosses midnight", () => {
    const instant = new Date("2026-12-20T23:30:00Z");
    expect(formatDashboardDate(instant, "Europe/Warsaw")).toBe("2026-12-21");
    expect(formatDashboardDate(instant, "America/Los_Angeles")).toBe(
      "2026-12-20",
    );
  });
});
