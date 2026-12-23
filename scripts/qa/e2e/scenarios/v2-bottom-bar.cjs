const { ORIGIN, assert, eventually } = require('../lib/harness.cjs');

/** Menu label of every "＋" row and the window it has to open. */
const ACTIONS = [
  'Sold an ad', 'Bought an ad', 'Plan mutual promotion', 'Post', 'Expense', 'Income', 'Transfer',
];

module.exports = {
  slug: 'v2-bottom-bar',
  name: 'New design at 390 px: every "＋" action opens its window, the bar covers nothing and hides in an open chat',
  async run({ page }) {
    await page.context().addCookies([{ name: 'nexeloq-appearance', value: 'v2.light', url: ORIGIN }]);
    await page.setViewportSize({ width: 390, height: 844 });
    const bar = page.getByRole('navigation', { name: 'Quick navigation' });

    for (const action of ACTIONS) {
      // Not "/": it sends the member back to the remembered page.
      await page.goto(ORIGIN + '/telegram-channels');
      await bar.getByRole('link', { name: 'Posts' }).waitFor({ timeout: 60000 });
      await bar.getByRole('button', { name: 'Add' }).click({ timeout: 60000 });
      await page.getByRole('dialog', { name: 'Add' }).getByRole('link', { name: action, exact: true }).click();
      // A post is written in the editor page, the same one the "new post" button opens.
      if (action === 'Post') {
        await page.waitForURL(/\/telegram-posts\/[^/]+\/editor/, { timeout: 60000 });
        await page.locator('[contenteditable="true"], textarea').first().waitFor({ timeout: 60000 });
        continue;
      }
      const opened = page.locator('[role="dialog"]:not(#v2-create)');
      await opened.first().waitFor({ timeout: 60000 }).catch(() => { throw new Error('No window for "' + action + '" at ' + page.url()); });
      await page.waitForURL((url) => !url.searchParams.has('create-new'));
      console.log(JSON.stringify({ action, window: (await opened.first().innerText()).split('\n').slice(0, 4).join(' | ') }));
    }

    await page.goto(ORIGIN + '/finance');
    await bar.waitFor();
    await eventually(() => page.evaluate(() => {
      window.scrollTo(0, document.body.scrollHeight);
      const top = document.querySelector('nav[aria-label="Quick navigation"]').getBoundingClientRect().top;
      return [...document.querySelectorAll('main button, main a[href]')]
        .filter((node) => node.getClientRects().length && node.getBoundingClientRect().bottom > top + 1 && node.getBoundingClientRect().top < window.innerHeight)
        .map((node) => node.textContent);
    }), (covered) => covered.length === 0, 'no button under the bar at the end of the page');

    await page.goto(ORIGIN + '/ad-sales/inbox');
    const strip = page.getByRole('navigation', { name: 'CRM navigation' });
    await strip.waitFor({ timeout: 60000 });
    await bar.waitFor();
    const [above, below] = [await strip.boundingBox(), await bar.boundingBox()];
    assert.ok(above.y + above.height <= below.y + 1, 'the CRM strip stands on the bar');

    await page.goto(ORIGIN + '/ad-sales/inbox?conversationId=missing');
    await page.locator('[data-chat-selected="true"]').waitFor({ timeout: 60000 });
    await bar.waitFor({ state: 'hidden' });
  },
};
