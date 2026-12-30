import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";

// Chrome cannot emulate iOS standalone. Substitute safe-area values into the real
// styles so this checks their geometry, not WebKit's viewport implementation.
const root = new URL("../../apps/web/src/components/", import.meta.url);
const bar = await readFile(new URL("layout/v2/bottom-bar.module.css", root), "utf8");
const inbox = await readFile(new URL("features/growth/ad-sales/crm/crm-inbox.module.css", root), "utf8");
const tabs = await readFile(new URL("layout/v2/section-tabs.module.css", root), "utf8");
const emulate = (css) => css.replaceAll("env(safe-area-inset-bottom)", "var(--safe-bottom)")
  .replaceAll("env(safe-area-inset-top)", "var(--safe-top)")
  .replaceAll("env(safe-area-inset-right)", "0px")
  .replaceAll("env(safe-area-inset-left)", "0px")
  .replaceAll("(-webkit-touch-callout: none)", "(display: grid)");

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.setContent(`<style>*{box-sizing:border-box}body{margin:0}:root{--safe-top:0px;--safe-bottom:34px}${emulate(bar)}${emulate(inbox)}.thread{display:flex;flex-direction:column;flex:1;min-height:0}.messages{flex:1;min-height:0}.crmComposer{height:56px}</style><nav class="bar"><div class="item">CRM</div></nav>`);
  const nav = await page.locator(".bar").evaluate((element) => ({ bottom: element.getBoundingClientRect().bottom, padding: getComputedStyle(element).paddingBottom }));
  assert.equal(nav.bottom, 844);
  assert.equal(nav.padding, "34px");
  await page.emulateMedia({ media: "screen" });
  await page.addStyleTag({ content: emulate(bar + tabs).replaceAll("(display-mode: standalone)", "(min-width: 1px)") });
  assert.equal(await page.locator(".bar").evaluate((element) => getComputedStyle(element).paddingBottom), "14px");
  await page.evaluate(() => { document.body.style.setProperty("--v2-bar", "67px"); document.body.insertAdjacentHTML("beforeend", '<div class="barSpace"></div>'); });
  assert.equal(await page.locator(".barSpace").evaluate((element) => element.getBoundingClientRect().height), 81);
  await page.setViewportSize({ width: 1280, height: 800 });
  assert.equal(await page.locator(".bar").evaluate((element) => getComputedStyle(element).display), "none");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator(".bar").evaluate((element) => element.remove());
  await page.evaluate(() => {
    document.body.insertAdjacentHTML("beforeend", '<div class="inbox" data-selected="true" style="--inbox-height:844px;--chat-safe-bottom:34px"><div class="thread"><div class="messages"></div><div class="crmComposer">input</div></div></div>');
  });
  let geometry = await page.locator(".crmComposer").evaluate((element) => ({ bottom: element.getBoundingClientRect().bottom, margin: getComputedStyle(element).marginBottom }));
  assert.equal(geometry.bottom, 810);
  assert.equal(geometry.margin, "34px");
  await page.setViewportSize({ width: 390, height: 500 });
  await page.locator(".inbox").evaluate((element) => { element.style.setProperty("--inbox-height", "500px"); element.style.setProperty("--chat-safe-bottom", "0px"); });
  geometry = await page.locator(".crmComposer").evaluate((element) => ({ bottom: element.getBoundingClientRect().bottom, margin: getComputedStyle(element).marginBottom }));
  assert.equal(geometry.bottom, 492);
  assert.equal(geometry.margin, "8px");
  console.log("PWA geometry: menu, safe area and keyboard viewport passed in headless Chrome");
} finally {
  await browser.close();
}
