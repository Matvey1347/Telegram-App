const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { chromium } = require('playwright-core');

test('unpaid and leads deals fit a phone without horizontal scrolling', async () => {
  const css = readFileSync(`${__dirname}/calendar-views.module.css`, 'utf8');
  const cardCss = readFileSync(`${__dirname}/calendar-card.module.css`, 'utf8');
  const browser = await chromium.launch({ executablePath: process.env.QA_CHROMIUM_EXECUTABLE || chromium.executablePath(), headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const days = Array.from({ length: 7 }, (_, i) => `<section class="date"><div class="rest">${i === 3 || i === 6 ? '<button class="event" data-kind="AD"><span class="line">Сделка</span><span class="facts" data-kind="AD"><span class="who">A</span><span>Залив</span><span class="leadPlaces"><span class="place"><span>АБ</span><span class="networkName">Очень длинное название канала</span></span><span>+18</span></span><span class="sr-only">не оплачено</span></span></button>' : ''}</div></section>`).join('');
    await page.setContent(`<!doctype html><style>body{margin:0}.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border-width:0}${css}${cardCss}</style><div class="scroller"><div class="week">${days}</div></div>`);
    const result = await page.evaluate(() => {
      const scroller = document.querySelector('.scroller');
      const pageWidth = document.documentElement.scrollWidth;
      scroller.scrollLeft = scroller.scrollWidth;
      const avatar = document.querySelector('.place > span');
      const canvas = document.createElement('canvas').getContext('2d');
      canvas.font = getComputedStyle(avatar).font;
      return { pageWidth, viewport: innerWidth, scrollLeft: scroller.scrollLeft,
        initialsWidth: canvas.measureText(avatar.textContent).width, avatarWidth: avatar.getBoundingClientRect().width,
        labels: [...document.querySelectorAll('.sr-only')].map(e => e.textContent) };
    });
    assert.equal(result.pageWidth, result.viewport);
    assert.equal(result.scrollLeft, 0);
    assert.ok(result.initialsWidth <= result.avatarWidth, 'fallback initials fit inside the avatar');
    assert.deepEqual(result.labels, ['не оплачено', 'не оплачено']);
  } finally { await browser.close(); }
});

test('a long VP network name stays inside each day card', async () => {
  const css = readFileSync(`${__dirname}/calendar-views.module.css`, 'utf8');
  const cardCss = readFileSync(`${__dirname}/calendar-card.module.css`, 'utf8');
  const browser = await chromium.launch({ executablePath: process.env.QA_CHROMIUM_EXECUTABLE || chromium.executablePath(), headless: true });
  try {
    for (const width of [390, 1440]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const cards = Array.from({ length: 4 }, (_, i) => `<section class="date"><div class="rest"><button class="event" data-kind="VP"><span class="line">Partner</span><span class="facts" data-kind="VP"><span class="who"><span>A</span></span><span class="metrics">VP</span><span class="places" data-vp-network="true" title="Сеть новостей Украины с очень длинным названием"><span>N</span><span class="networkName">Сеть новостей Украины с очень длинным названием</span></span></span></button></div></section>`).join('');
      await page.setContent(`<!doctype html><style>body{margin:0}button{box-sizing:border-box}${css}${cardCss}</style><div class="scroller"><div class="week">${cards}</div></div>`);
      const dimensions = await page.evaluate(() => ({
        pageWidth: document.documentElement.scrollWidth,
        cards: [...document.querySelectorAll('.event')].map(card => {
          const box = card.getBoundingClientRect();
          const name = card.querySelector('.networkName');
          const label = name.getBoundingClientRect();
          return { cardRight: box.right, labelRight: label.right, labelWidth: label.width, clipped: name.scrollWidth > name.clientWidth };
        }),
      }));
      assert.equal(dimensions.pageWidth, width);
      assert.equal(dimensions.cards.length, 4);
      for (const card of dimensions.cards) {
        assert.ok(card.labelRight <= card.cardRight, 'network name must not overflow its card');
        assert.ok(card.labelWidth > 40, 'the name keeps the free width, not an avatar box');
        if (width > 600) assert.ok(card.clipped, 'the long name must be truncated in a narrow day column');
      }
      await page.close();
    }
  } finally { await browser.close(); }
});

test('scrolling to today keeps it above the mobile navigation', async () => {
  const css = readFileSync(`${__dirname}/calendar-views.module.css`, 'utf8');
  const browser = await chromium.launch({ executablePath: process.env.QA_CHROMIUM_EXECUTABLE || chromium.executablePath(), headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.setContent(`<!doctype html><style>body{margin:0;--v2-bar:67px;--v2-header:62px}main{padding-bottom:91px}.bar{position:fixed;bottom:0;height:67px;width:100%}${css}</style><main><div style="height:1200px"></div><section class="date" style="height:44px">Today</section></main><div class="bar"></div>`);
    const result = await page.evaluate(() => {
      const today = document.querySelector('.date');
      today.scrollIntoView({ block: 'nearest' });
      return { bottom: today.getBoundingClientRect().bottom, barTop: document.querySelector('.bar').getBoundingClientRect().top };
    });
    assert.ok(result.bottom <= result.barTop, 'today must not be hidden under navigation');
  } finally { await browser.close(); }
});
