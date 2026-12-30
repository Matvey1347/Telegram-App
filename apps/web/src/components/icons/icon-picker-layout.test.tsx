import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { IconPicker } from "./icon-picker";

vi.mock("@/lib/api", () => ({ iconsApi: { list: () => Promise.resolve([]) } }));

it("keeps emoji choices and the remove button inside a narrow viewport", async () => {
  const chrome = [process.env.QA_CHROMIUM_EXECUTABLE, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/chromium"].find(path => path && existsSync(path));
  if (!chrome) throw new Error("Chrome is required for the icon picker layout test");
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><div data-app-modal="true"><IconPicker uiLocale="ru" defaultOpen onChange={() => {}} /></div></QueryClientProvider>);
  await screen.findByTitle("grinning face");
  const require = createRequire(resolve(process.cwd(), "package.json"));
  const tailwindPath = require.resolve("@tailwindcss/postcss");
  const postcss = require(require.resolve("postcss", { paths: [tailwindPath] }));
  const source = resolve(process.cwd(), "src/app/globals.css");
  const v2css = readFileSync(resolve(process.cwd(), "src/app/(internal)/nexeloq-v2/components.css"), "utf8");
  const css = (await postcss([require(tailwindPath)()]).process(readFileSync(source, "utf8"), { from: source })).css;
  const { chromium } = createRequire(resolve(process.cwd(), "../../package.json"))("playwright-core");
  const browser = await chromium.launch({ executablePath: chrome, headless: true, args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage();
    for (const width of [390, 1440]) for (const theme of ["light", "dark"]) {
    await page.setViewportSize({ width, height: 844 });
    await page.setContent(`<html data-design="v2" data-theme="${theme}"><style>${css}${v2css}</style><body>${document.body.innerHTML}</body></html>`);
    const bounds = await page.getByText("Убрать", { exact: true }).boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
    const clipped = await page.locator(".grid button").evaluateAll((buttons: Element[]) => buttons.some((button) => {
      const area = button.closest(".overflow-y-auto")!.getBoundingClientRect();
      const box = button.getBoundingClientRect();
      return box.left < area.left || box.right > area.right;
    }));
    expect(await page.locator(".grid button").count()).toBeGreaterThan(0);
    expect(clipped).toBe(false);
    }
  } finally { await browser.close(); }
}, 30_000);
