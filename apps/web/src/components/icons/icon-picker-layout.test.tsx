import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { IconPicker } from "./icon-picker";

vi.mock("@/lib/api", () => ({ iconsApi: { list: () => Promise.resolve([]) } }));

it("keeps emoji choices and the remove button inside the picker without overlap", async () => {
  const chrome = [process.env.QA_CHROMIUM_EXECUTABLE, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(path => path && existsSync(path));
  if (!chrome) throw new Error("Chrome is required for the icon picker layout test");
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
    for (const width of [320, 390, 1440]) {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const view = render(<QueryClientProvider client={client}><div data-app-modal="true"><IconPicker uiLocale="ru" defaultOpen onChange={() => {}} /></div></QueryClientProvider>);
      await screen.findByTitle("grinning face");
      const markup = document.body.innerHTML;
      view.unmount();
      await page.setViewportSize({ width, height: 844 });
      for (const theme of ["light", "dark"]) {
        await page.setContent(`<!doctype html><html data-design="v2" data-theme="${theme}"><style>${css}${v2css}</style><body>${markup}</body></html>`);
        const remove = page.getByText("Убрать", { exact: true });
        const bounds = await remove.boundingBox();
        const panel = await remove.locator('xpath=ancestor::div[contains(@style, "position: fixed")]').boundingBox();
        expect(bounds).not.toBeNull();
        expect(panel).not.toBeNull();
        expect(panel!.x).toBeGreaterThanOrEqual(0);
        expect(panel!.x + panel!.width).toBeLessThanOrEqual(width);
        expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(panel!.x + panel!.width);
        const buttons = page.locator(".grid button");
        expect(await buttons.count()).toBeGreaterThan(0);
        const layout = await buttons.evaluateAll((elements: Element[]) => elements.some((button, index) => {
          const area = button.closest(".overflow-y-auto")!.getBoundingClientRect();
          const box = button.getBoundingClientRect();
          const previous = elements[index - 1];
          const priorBox = previous?.parentElement === button.parentElement ? previous.getBoundingClientRect() : null;
          return box.left < area.left || box.right > area.right || Boolean(priorBox && priorBox.top === box.top && priorBox.right > box.left);
        }));
        expect(layout).toBe(false);
      }
    }
  } finally { await browser.close(); }
}, 30_000);
