import { describe, expect, it } from "vitest";
import { crmTabFromPathname, CRM_REMEMBERED_TABS } from "./crm-remembered-tab";
import nextConfig from "../../../../next.config";

describe("removed CRM tabs", () => {
  it("redirects calendar and analytics to deals in next.config", async () => {
    const redirects = (await nextConfig.redirects?.()) ?? [];
    expect(redirects).toEqual(
      expect.arrayContaining([
        { source: "/ad-sales/calendar", destination: "/ad-sales/sales", permanent: false },
        { source: "/ad-sales/analytics", destination: "/ad-sales/sales", permanent: false },
      ]),
    );
  });
  it("no longer remembers the calendar tab", () => {
    expect(CRM_REMEMBERED_TABS).not.toContain("calendar");
    expect(crmTabFromPathname("/ad-sales/calendar")).toBeNull();
  });
});
