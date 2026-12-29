import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const css = (path) => readFileSync(path, "utf8")
  .replaceAll("env(safe-area-inset-top)", "47px")
  .replaceAll("env(safe-area-inset-bottom)", "34px")
  .replaceAll("env(safe-area-inset-right)", "0px")
  .replaceAll("env(safe-area-inset-left)", "0px")
  .replace(/:global\(([^)]+)\)/g, "$1");

test("v2 shell meets the safe areas in both themes at 390px", async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const styles = ["apps/web/src/app/(internal)/nexeloq-v2.css", "apps/web/src/components/layout/v2/app-shell-v2.module.css", "apps/web/src/components/layout/v2/bottom-bar.module.css"].map(css).join("\n");
    await page.setContent(`<style>*{box-sizing:border-box}body{margin:0}${styles}</style><div class="shell"><header class="header">Header</header><main class="main" style="height:1600px">Content</main><nav class="bar"><button class="item">Menu</button></nav></div>`);
    for (const theme of ["light", "dark"]) {
      await page.evaluate((value) => { document.documentElement.dataset.design = "v2"; document.documentElement.dataset.theme = value; }, theme);
      const state = await page.evaluate(() => {
        const header = document.querySelector("header").getBoundingClientRect();
        const menu = document.querySelector("nav").getBoundingClientRect();
        return { overlay: getComputedStyle(document.body, "::before").content, headerTop: header.top, menuBottom: menu.bottom, menuPadding: getComputedStyle(document.querySelector("nav")).paddingBottom };
      });
      assert.equal(state.overlay, "none");
      assert.equal(state.headerTop, 0);
      assert.equal(state.menuBottom, 844);
      assert.equal(state.menuPadding, "34px");
      await page.evaluate(() => window.scrollTo(0, 400));
      assert.equal(await page.locator("header").evaluate((el) => el.getBoundingClientRect().top), 0);
    }
    await page.evaluate(() => { document.documentElement.dataset.theme = "light"; document.documentElement.dataset.legacyIosStatusBar = "true"; });
    assert.equal(await page.evaluate(() => getComputedStyle(document.body, "::before").backgroundColor), "rgb(18, 61, 40)");
    await page.evaluate(() => { delete document.documentElement.dataset.design; });
    assert.equal(await page.evaluate(() => getComputedStyle(document.body, "::before").content), "none");
  } finally { await browser.close(); }
});
