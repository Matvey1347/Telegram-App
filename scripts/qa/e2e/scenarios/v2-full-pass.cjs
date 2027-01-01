const { ORIGIN, assert, eventually } = require('../lib/harness.cjs');

const SIZES = [{ width: 390, height: 844 }, { width: 1440, height: 980 }];
const PAGES = [
  '/', '/finance', '/telegram-channels?tab=channels', '/telegram-channels?tab=networks', '/publication-calendar', '/telegram-posts/summary',
  '/telegram-bots', '/ad-sales', '/ad-sales/inbox', '/ad-sales/sales', '/ad-campaigns', '/ad-campaigns?section=mutual-promotion', '/promos',
  '/ai', '/scheduled-tasks', '/trash', '/settings', '/settings/notifications', '/roles', '/account',
];

module.exports = {
  slug: 'v2-full-pass',
  name: 'New design, every section at 390 and 1440 px in both themes: opens without an error and fits the width; long metric names stay in their tiles',
  fixtures: { channels: ['Alpha'], adProducts: false, locale: 'ru' },
  async run({ page, channels: [channel] }) {
    const broken = [];
    page.on('pageerror', (error) => broken.push(`${page.url()}: ${error.message}`));
    page.on('response', (response) => { if (response.status() >= 500) broken.push(`${page.url()}: ${response.status()} ${new URL(response.url()).pathname}`); });
    await page.context().addCookies([{ name: 'nexeloq-design-choice', value: 'v2.light', url: ORIGIN }]);
    const state = () => page.evaluate(() => ({
      design: document.documentElement.dataset.design,
      wide: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      text: document.querySelector('main')?.innerText.length ?? 0,
    }));
    for (const size of SIZES) {
      await page.setViewportSize(size);
      for (const path of PAGES) {
        const at = `${path}, ${size.width}px`;
        assert.equal((await page.goto(ORIGIN + '/new' + path)).status(), 200, at);
        await eventually(state, (now) => now.design === 'v2' && now.text > 20, at + ' to open');
        for (const theme of ['light', 'dark']) {
          await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
          await eventually(state, (now) => now.wide <= 0, `${at}, ${theme} to fit the width`);
        }
      }

      // Long Russian names of the audience figures ran over the neighbouring tiles.
      await page.goto(`${ORIGIN}/new/telegram/channels/${channel.id}`);
      const labels = page.locator('.nx-metric-label');
      await labels.first().waitFor({ timeout: 60000 });
      const over = await labels.evaluateAll((items) => items.map((item) => {
        const range = document.createRange();
        range.selectNodeContents(item);
        return { name: item.textContent, by: Math.round(range.getBoundingClientRect().right - item.parentElement.getBoundingClientRect().right) };
      }).filter(({ by }) => by > 0));
      assert.deepEqual(over, [], `metric names outside their tiles at ${size.width}px`);
    }

    // The search of lead sources was 50 px wide on a phone, and the deals page had no Settings tab.
    await page.setViewportSize(SIZES[0]);
    await page.goto(ORIGIN + '/new/ad-sales/sales');
    await page.getByRole('main').getByRole('link', { name: 'Настройки', exact: true }).waitFor({ timeout: 60000 });
    await page.goto(ORIGIN + '/new/ad-sales?view=leads');
    const search = page.getByRole('textbox', { name: 'Поиск источников' });
    await search.waitFor({ timeout: 60000 });
    await eventually(async () => (await search.boundingBox())?.width ?? 0, (width) => width > 250, 'the search of sources to take its own row');
    assert.deepEqual(broken, [], 'pages that threw an error');
  },
};
