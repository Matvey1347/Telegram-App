const { ORIGIN, assert, eventually } = require('../lib/harness.cjs');
const { seedStartedPlan } = require('./vp-add-partner-post.cjs');

const noRawKeys = (text) => assert.doesNotMatch(text, /telegramPosts\.|CROSS_PROMOTION_/, 'the screen must show words, never a translation key or an error code');

module.exports = {
  slug: 'vp-move',
  name: 'VP: moving a still-scheduled partner post goes through Telegram and speaks in words',
  async run(ctx) {
    const { page } = ctx;
    const plan = await seedStartedPlan(ctx);
    const requests = [];
    page.on('request', (request) => {
      if (request.url().includes('/cross-promotion-plans/' + plan.id) && request.method() !== 'GET') requests.push(request.method() + ' ' + request.url().split('/api')[1]);
    });
    await page.goto(ORIGIN + '/ad-campaigns?section=mutual-promotion');
    await page.getByRole('tab', { name: /^Active/ }).click();
    await page.getByRole('button', { name: 'Open promotion ' + plan.title, exact: true }).click();
    await page.getByRole('button', { name: 'Add partner post' }).waitFor();
    await page.getByText('Time for all').nth(1).locator('xpath=..').locator('input:visible').first().fill('23:50');
    await page.getByRole('button', { name: 'Update', exact: true }).click();
    // Telegram takes the move (or reports a channel it refused): either way the
    // save request is made and the screen has no raw key or code.
    await eventually(async () => requests, (list) => list.some((line) => line.startsWith('PATCH ')), 'the move save request');
    await page.waitForTimeout(1500);
    noRawKeys(await page.locator('body').innerText());
  },
};
