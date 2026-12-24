const { ORIGIN, assert } = require('../lib/harness.cjs');
const { seedStartedPlan } = require('./vp-add-partner-post.cjs');

module.exports = {
  slug: 'vp-interrupted-addition', fixtures: {},
  name: 'VP: interrupted addition requires reconciliation at mobile width',
  async run(ctx) {
    const { page, db } = ctx;
    const plan = await seedStartedPlan(ctx);
    await db.crossPromotionPlan.update({
      where: { id: plan.id },
      data: { status: 'RESCHEDULING', claimType: 'ADDITION', claimToken: 'test-claim',
        claimPreviousStatus: 'ACTIVE', updatedAt: new Date(Date.now() - 6 * 60_000) },
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(ORIGIN + '/ad-campaigns?section=mutual-promotion');
    await page.getByRole('tab', { name: /^Draft/ }).click();
    const warning = /may have been sent to Telegram/i;
    await page.getByText(warning).waitFor();
    await page.getByRole('button', { name: 'Open promotion ' + plan.title, exact: true }).click();
    await page.getByRole('alert').filter({ hasText: warning }).waitFor();
    assert.equal(await page.getByRole('button', { name: /^(Update|Activate and schedule|Continue scheduling)$/ }).count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'page overflows at 390px');
    const stored = await db.crossPromotionPlan.findUniqueOrThrow({ where: { id: plan.id } });
    assert.equal(stored.status, 'RESCHEDULING');
    assert.equal(stored.placementPostIds.length, 2);
  },
};
