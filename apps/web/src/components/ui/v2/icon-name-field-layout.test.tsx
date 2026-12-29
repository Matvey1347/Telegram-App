// @vitest-environment node
import { createRequire } from "node:module";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { IconNameField } from "./icon-name-field";

vi.mock("@/components/icons/icon-picker", () => ({
  IconPicker: () => <button type="button" aria-label="Choose icon" />,
}));

it("aligns the icon and name borders in the new design", async () => {
  const chrome = [process.env.QA_CHROMIUM_EXECUTABLE, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(path => path && existsSync(path));
  if (!chrome) throw new Error("Chrome is required for the field layout test; set QA_CHROMIUM_EXECUTABLE");
  const { chromium } = createRequire(resolve(process.cwd(), "../../package.json"))("playwright-core");
  const css = readFileSync(resolve(process.cwd(), "src/app/(internal)/nexeloq-v2/components.css"), "utf8");
  const html = renderToStaticMarkup(<IconNameField label="Name" picker={{} as never} input={{}} />);
  const browser = await chromium.launch({ executablePath: chrome, headless: true, args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage();
    await page.setContent(`<html data-design="v2"><style>*{box-sizing:border-box}.pt-2{padding-top:8px}.mb-2{margin-bottom:8px}${css}</style><body>${html}</body></html>`);
    const bounds = await page.locator(".nx-icon-name-field").evaluate((row: Element) => {
      const icon = row.querySelector("button")!.getBoundingClientRect();
      const field = row.querySelector(".nx-box-control")!.getBoundingClientRect();
      return { iconTop: icon.top, iconBottom: icon.bottom, fieldTop: field.top, fieldBottom: field.bottom };
    });
    expect(bounds.iconTop).toBeCloseTo(bounds.fieldTop, 0);
    expect(bounds.iconBottom).toBeCloseTo(bounds.fieldBottom, 0);
  } finally {
    await browser.close();
  }
}, 30_000);
