const { ORIGIN, assert, eventually } = require('../lib/harness.cjs');

const PHONE = { width: 390, height: 844 };

module.exports = {
  // The overflow was found in the Russian UI: its labels are the widest.
  slug: 'v2-posts-narrow', name: 'New design at 390 px: the Posts page is not wider than the screen',
  fixtures: { channels: ['Alpha'], adProducts: false, locale: 'ru' },
  async run({ page, db, channels: [channel] }) {
    await db.telegramChannel.update({ where: { id: channel.id }, data: { title: 'Test 2' } });
    await page.context().addCookies([{ name: 'nexeloq-design-choice', value: 'v2.light', url: ORIGIN }]);
    await page.setViewportSize(PHONE);
    await page.goto(`${ORIGIN}/telegram-posts/${channel.id}/editor`);
    const header = page.locator('[data-app-page-header]');
    const picker = header.getByRole('button', { name: /Test 2/ });
    await picker.waitFor({ timeout: 60000 });
    await page.evaluate(() => document.fonts.ready);
    // The header may be mounted again while the page loads: a button seen a moment ago has no box yet.
    const box = await eventually(() => picker.boundingBox(), Boolean, 'the channel picker to have a place on the page');
    assert.ok(box.x >= 0 && box.x + box.width <= PHONE.width, `the channel picker spans ${box.x}..${box.x + box.width}px`);
    // The new design keeps only the channel choice in the header.
    assert.equal(await page.getByRole('button', { name: 'Перепланировать запланированные публикации' }).count(), 0);
    for (const name of ['Импорт', 'Календарь']) {
      assert.equal(await header.getByRole('button', { name, exact: true }).count(), 0, `no "${name}" in the header`);
    }
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(width <= PHONE.width, `the page is ${width}px wide`);
  },
};
