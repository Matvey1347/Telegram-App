import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Regression for task 9823: the «Sell ad» header button on /new/ad-sales was a
// hardcoded English literal and ignored the interface language.
describe("ad sales page header locale", () => {
  const relative = "src/components/features/growth/ad-sales/ad-sales-page.tsx";
  const file = existsSync(relative) ? relative : join("apps/web", relative);
  const source = readFileSync(file, "utf8");

  it("takes the sell-ad label from the shared crmClients dictionary", () => {
    expect(source).toContain('t("crmClients.sellAd")');
  });

  it("does not keep the English literal as JSX text", () => {
    expect(source).not.toMatch(/>\s*Sell ad\s*</);
    expect(source).not.toMatch(/^\s*Sell ad\s*$/m);
  });
});
