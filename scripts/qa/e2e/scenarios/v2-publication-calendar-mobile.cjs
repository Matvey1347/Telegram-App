const { ORIGIN, assert } = require('../lib/harness.cjs');

module.exports = {
  slug: 'calendar-mobile',
  name: 'Publication calendar controls fit a phone with a long plan name',
  fixtures: { channels: ['Alpha'], adProducts: false, locale: 'ru' },
  async run({ page, db, workspaceId, marker }) {
    await db.telegramPublicationSchedule.create({ data: {
      workspaceId, isDefault: true, name: marker + ' Очень длинное название расписания публикаций для проверки',
    } });
    for (const width of [320, 360, 375, 390, 400, 401, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${ORIGIN}/new/publication-calendar`);
      const period = page.getByRole('button', { name: 'Сколько показать' });
      const schedules = page.getByRole('button', { name: 'Расписания', exact: true });
      await schedules.waitFor();
      await page.getByRole('button', { name: 'План публикаций' }).filter({ hasText: marker }).waitFor();
      for (const control of [period, schedules]) {
        const box = await control.boundingBox();
        assert.ok(box && box.x >= 0 && box.x + box.width <= width, `calendar control fits at ${width}px`);
      }
      await schedules.click();
      const create = page.getByRole('button', { name: 'Новое расписание' });
      await create.waitFor();
      const label = create.locator('span');
      assert.equal(await label.innerText(), 'Новое расписание');
      assert.ok(await label.isVisible(), `create label is visible at ${width}px`);
      const title = page.getByRole('heading', { name: 'Расписания публикаций' });
      assert.ok(await title.evaluate((node) => node.scrollWidth <= node.clientWidth), `dialog title fits at ${width}px`);
      const box = await create.boundingBox();
      assert.ok(box && box.x >= 0 && box.x + box.width <= width, `create button fits at ${width}px`);
    }
  },
};
