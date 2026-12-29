const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { chromium } = require('playwright-core');

test('unpaid deals do not widen the page while the week remains scrollable', async () => {
  const css = readFileSync(`${__dirname}/calendar-views.module.css`, 'utf8');
  const cardCss = readFileSync(`${__dirname}/calendar-card.module.css`, 'utf8');
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || chromium.executablePath(), headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const days = Array.from({ length: 7 }, (_, i) => `<section class="date"><div class="rest">${i === 3 || i === 6 ? '<button class="event" data-kind="AD"><span class="line">Сделка</span><span class="facts" data-kind="AD"><span class="who">A</span><span class="sr-only">не оплачено</span></span></button>' : ''}</div></section>`).join('');
    await page.setContent(`<style>body{margin:0}.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border-width:0}${css}${cardCss}</style><div class="scroller"><div class="week">${days}</div></div>`);
    const result = await page.evaluate(() => {
      const scroller = document.querySelector('.scroller');
      const pageWidth = document.documentElement.scrollWidth;
      scroller.scrollLeft = scroller.scrollWidth;
      return { pageWidth, viewport: innerWidth, scrollLeft: scroller.scrollLeft,
        contained: [...document.querySelectorAll('.sr-only')].every(e => scroller.contains(e.offsetParent)),
        labels: [...document.querySelectorAll('.sr-only')].map(e => e.textContent) };
    });
    assert.equal(result.pageWidth, result.viewport);
    assert.ok(result.scrollLeft > 0);
    assert.ok(result.contained, 'accessible labels must be positioned within the scrolling area');
    assert.deepEqual(result.labels, ['не оплачено', 'не оплачено']);
  } finally { await browser.close(); }
});
