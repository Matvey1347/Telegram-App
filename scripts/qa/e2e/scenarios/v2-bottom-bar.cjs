const { ORIGIN, assert, eventually } = require('../lib/harness.cjs');

/** One window: the amount typed for an expense is still there for an income and a transfer. */
const moneyWindow = async (page) => {
  const sheet = page.getByRole('dialog', { name: 'Finance', exact: true });
  const amount = sheet.getByRole('textbox', { name: 'Amount', exact: true });
  await amount.fill('25');
  const tabs = sheet.getByRole('group', { name: 'What to record' });
  for (const [tab, submit] of [['Expense', 'Record expense'], ['Income', 'Record income'], ['Transfer', 'Transfer']]) {
    await tabs.getByRole('button', { name: tab, exact: true }).click();
    await sheet.getByRole('button', { name: submit, exact: true }).last().waitFor();
    assert.equal(await amount.inputValue(), '25', 'the amount on the tab ' + tab);
  }
};

/** Menu label of every "＋" row, in the menu's order, how to identify its window, and whether it opens over the current page. */
const ACTIONS = [
  ['Sold an ad', /^\s*Cancel\s+Ad sale\s[\s\S]*Who bought it\?/, true],
  ['Leads paid', /Leads paid/, true],
  ['Mutual promotion', /^Cancel\nMutual promotion\n/, true],
  ['Finance', moneyWindow, true],
];

module.exports = {
  slug: 'v2-bottom-bar',
  name: 'New design at 390 px: every "＋" action opens its window, the bar covers nothing and hides in an open chat',
  async run({ page }) {
    await page.context().addCookies([{ name: 'nexeloq-design-choice', value: 'v2.light', url: ORIGIN }]);
    await page.setViewportSize({ width: 390, height: 844 });
    const bar = page.getByRole('navigation', { name: 'Quick navigation' });

    for (const [action, expected, inPlace] of ACTIONS) {
      // Not "/": it sends the member back to the remembered page.
      await page.goto(ORIGIN + '/telegram-channels');
      await bar.getByRole('link', { name: 'CRM' }).waitFor({ timeout: 60000 });
      assert.equal(await bar.getByRole('link', { name: 'Posts' }).count(), 0, 'publications are not in the quick navigation');
      await bar.getByRole('button', { name: 'Add' }).click({ timeout: 60000 });
      const menu = page.getByRole('dialog', { name: 'Add' });
      // The first button of the sheet closes it; every other button or link is a row.
      assert.deepEqual((await menu.locator('a, button').allInnerTexts()).slice(1), ACTIONS.map(([label]) => label), 'rows of the menu');
      const here = page.url();
      await menu.getByRole(inPlace ? 'button' : 'link', { name: action, exact: true }).click();
      if (typeof expected === 'function') {
        await expected(page);
      } else {
        const opened = page.locator('dialog[open], [role="dialog"]:not(#v2-create)').first();
        await eventually(() => opened.innerText({ timeout: 1000 }).catch(() => ''), (text) => expected.test(text), 'the window of "' + action + '"');
      }
      await page.waitForURL((url) => !url.searchParams.has('create-new'));
      if (inPlace) assert.equal(page.url(), here, 'the address under the window of "' + action + '"');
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
