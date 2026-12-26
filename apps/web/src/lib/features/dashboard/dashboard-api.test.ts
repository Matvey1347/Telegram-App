import { describe, expect, it, vi } from "vitest";
import type { AxiosInstance } from "axios";
import { createDashboardApi } from "./dashboard-api";

describe("dashboard comparison request", () => {
  it("excludes the unused advertising sales breakdown", async () => {
    const get = vi.fn().mockResolvedValue({ data: { periods: [] } });
    const api = createDashboardApi({ get } as unknown as AxiosInstance);
    await api.getComparison({ dateFrom: "2026-10-01", dateTo: "2026-10-07" });
    expect(get).toHaveBeenCalledWith("/dashboard/comparison", {
      params: { dateFrom: "2026-10-01", dateTo: "2026-10-07", includeSales: false },
    });
  });
});

describe("dashboard intake request", () => {
  it("sends the test start to the API", async () => {
    const get = vi.fn().mockResolvedValue({ data: {} });
    const api = createDashboardApi({ get } as unknown as AxiosInstance);
    await api.getIntakeTest({ since: "2026-12-26T16:29:00.000Z" });
    expect(get).toHaveBeenCalledWith("/dashboard/theories/intake-test", {
      params: { since: "2026-12-26T16:29:00.000Z" },
    });
  });
});
