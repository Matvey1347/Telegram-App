import { describe, expect, it } from "vitest";
import { CRM_REMOVED_ROUTE_REDIRECTS } from "./crm-removed-routes";
import { crmTabFromPathname, CRM_REMEMBERED_TABS } from "./crm-remembered-tab";
import nextConfig from "../../../../next.config";

describe("removed CRM tabs", () => {
  it("redirects calendar and analytics to deals", () => {
    expect(
      CRM_REMOVED_ROUTE_REDIRECTS.map((r) => [r.source, r.destination]),
    ).toEqual([
      ["/ad-sales/calendar", "/ad-sales/sales"],
      ["/ad-sales/analytics", "/ad-sales/sales"],
    ]);
  });
  it("registers the redirects in next.config", async () => {
    const redirects = await nextConfig.redirects?.();
    expect(redirects).toEqual(expect.arrayContaining([...CRM_REMOVED_ROUTE_REDIRECTS]));
  });
  it("no longer remembers the calendar tab", () => {
    expect(CRM_REMEMBERED_TABS).not.toContain("calendar");
    expect(crmTabFromPathname("/ad-sales/calendar")).toBeNull();
  });
});
