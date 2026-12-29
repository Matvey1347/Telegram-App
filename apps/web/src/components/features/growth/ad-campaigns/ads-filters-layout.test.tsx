// @vitest-environment node
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { AdsFiltersPanel } from "./ads-filters-panel";

vi.mock("@/providers/i18n-provider", () => ({
  useI18n: () => ({ t: (key: string) => key }),
  useOptionalI18n: () => null,
}));

it("keeps search and period alongside each other in the desktop campaign filter dialog", async () => {
  const chrome = [process.env.QA_CHROMIUM_EXECUTABLE, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(path => path && existsSync(path));
  if (!chrome) throw new Error("Chrome is required; set QA_CHROMIUM_EXECUTABLE");
  const { chromium } = createRequire(resolve(process.cwd(), "../../package.json"))("playwright-core");
  const css = readFileSync(resolve(process.cwd(), "src/app/(internal)/nexeloq-v2/components.css"), "utf8");
  const noop = () => undefined;
  const markup = renderToStaticMarkup(<AdsFiltersPanel viewMode="campaigns" dialog extra={<button>Scope</button>}
    networks={[]} channels={[]} channelScopeState={{} as never} onChannelScopeChange={noop}
    search="" setSearch={noop} resetPage={noop} dateFrom="" dateTo="" setDateFrom={noop} setDateTo={noop}
    sort={{} as never} setSort={noop} showSort={false} />);
  const browser = await chromium.launch({ executablePath: chrome, headless: true, args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage();
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.setContent(`<html data-design="v2"><style>*{box-sizing:border-box}.grid{display:grid}.min-w-0{min-width:0}.gap-3{gap:12px}.sheet{width:min(100%,560px);padding:24px}${css}</style><div class="sheet">${markup}</div></html>`);
      const positions = await page.evaluate(() => {
        const search = document.querySelector("input")!.getBoundingClientRect();
        const period = [...document.querySelectorAll("button")].find(button => button.hasAttribute("data-field"))!.getBoundingClientRect();
        return { searchTop: search.top, periodTop: period.top, searchRight: search.right, periodLeft: period.left };
      });
      if (width === 1440) {
        expect(Math.abs(positions.searchTop - positions.periodTop)).toBeLessThanOrEqual(1);
        expect(positions.searchRight).toBeLessThanOrEqual(positions.periodLeft);
      } else {
        expect(positions.periodTop).toBeGreaterThan(positions.searchTop);
      }
    }
  } finally { await browser.close(); }
}, 30_000);
