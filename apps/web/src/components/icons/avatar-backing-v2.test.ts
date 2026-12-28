import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

/** Every v2 avatar that paints a colour of its own behind the letters. */
const COLOURED = [
  "../features/operations/dashboard/v2/today-v2.module.css",
  "../features/growth/ad-campaigns/mutual-promotion/v2/promotion-wizard.module.css",
];

it("keeps the colour of a placeholder away from under a photo", () => {
  for (const file of COLOURED) {
    const css = readFileSync(resolve(__dirname, file), "utf8");
    expect(css, file).toMatch(/\.avatar:has\(img\) \{ background: none; \}/);
    expect(css, file).not.toMatch(/\.avatar\[data-(channel|small)="true"\] \{[^}]*border-radius/);
  }
});
