const { API, ORIGIN, assert, eventually } = require('../lib/harness.cjs');

/** In-app links of the page that would drop the member out of the new design. */
const lostLinks = (page) => page.evaluate(() => [...document.querySelectorAll('a[href^="/"]')]
  .map((link) => link.getAttribute('href')).filter((href) => !/^\/(new|old)(?=[/?#]|$)/.test(href)));

module.exports = {
  slug: 'v2-new-address',
  name: '/new/... shows the whole site in the new design and stays in the address; plain addresses follow the profile, the old design opens by its address and leads back',
  async run({ page, channels }) {
    const design = () => page.evaluate(() => document.documentElement.dataset.design ?? 'classic');
    const at = async (path, expected = 'v2') => {
      await page.waitForURL((url) => url.pathname + url.search === path, { timeout: 60000 });
      await eventually(design, (value) => value === expected, expected + ' design at ' + path);
    };
    const menu = page.locator('[data-v2-sidebar]');
    const problems = [];
    page.on('console', (message) => /hydrat/i.test(message.text()) && problems.push(message.text()));
    page.on('pageerror', (error) => problems.push(error.message));

    // This browser chose the old design: the address alone opens the new one.
    for (const path of ['/new/telegram-channels', '/new/ad-campaigns', '/new/finance', '/new/ad-sales', '/new/settings', '/new/account']) {
      await page.goto(ORIGIN + path);
      await at(path);
      await menu.locator('nav a').first().waitFor({ timeout: 60000 });
      assert.deepEqual(await lostLinks(page), [], 'links without /new at ' + path);
    }

    // Menu, reload, back, a server redirect and a page with an id in its address.
    await menu.getByRole('link', { name: 'Settings', exact: true }).click();
    await at('/new/settings');
    assert.equal(await menu.locator('a[href="/new/trash"], a[href="/new/scheduled-tasks"]').count(), 0);
    const settings = page.locator('main');
    const tasks = settings.getByRole('link', { name: 'Scheduled tasks', exact: true });
    assert.equal(await tasks.getAttribute('href'), '/new/scheduled-tasks');
    await settings.getByRole('link', { name: 'Trash', exact: true }).click();
    await at('/new/trash');
    await page.reload();
    await at('/new/trash');
    await page.goBack();
    await at('/new/settings');
    await page.goBack();
    await at('/new/account');
    await page.goto(ORIGIN + '/new/ai?from=link');
    await at('/new/ai?from=link');
    const tabs = page.getByRole('navigation', { name: 'AI sections' });
    assert.equal(await tabs.getByRole('link', { name: 'Limits' }).count(), 0);
    await page.goto(ORIGIN + '/new/ai?tab=limits');
    await at('/new/ai?tab=limits');
    await tabs.getByRole('link', { name: 'Spending' }).and(tabs.locator('[aria-current="page"]')).waitFor();
    await page.goto(ORIGIN + '/new/ai/limits');
    await at('/new/ai/usage');
    await tabs.getByRole('link', { name: 'Spending' }).and(tabs.locator('[aria-current="page"]')).waitFor();
    await page.getByRole('button', { name: /Monthly limit/ }).click();
    const limitDialog = page.getByRole('dialog', { name: 'Monthly limit' });
    await limitDialog.getByRole('button', { name: 'Close' }).click();
    assert.deepEqual(await lostLinks(page), [], 'links without /new on the AI page');
    await page.goto(ORIGIN + '/new/settings/ai-usage?from=link');
    await at('/new/ai/usage?from=link');
    await tabs.getByRole('link', { name: 'Spending' }).and(tabs.locator('[aria-current="page"]')).waitFor();
    const editor = '/new/telegram-posts/' + channels[0].id + '/editor';
    await page.goto(ORIGIN + editor);
    await at(editor);
    await page.locator('[contenteditable="true"], textarea').first().waitFor({ timeout: 60000 });

    // Code that forgets the prefix.
    await page.evaluate(() => { window.location.href = '/scheduled-tasks'; });
    await at('/new/scheduled-tasks');

    // Signed out: the login page is in the new design too and returns to the same page.
    const [session] = (await page.context().cookies(API)).filter(({ name }) => name === 'session');
    // Leave the app first: a request of the open page that is answered 401 once the cookie is
    // gone sends that page to the login, and its redirect aborts the goto below.
    await page.goto(ORIGIN + '/health');
    await page.context().clearCookies({ name: 'session' });
    await page.goto(ORIGIN + '/new/finance?tab=overview');
    await at('/new/login?redirect=' + encodeURIComponent('/new/finance?tab=overview'));
    assert.deepEqual(await lostLinks(page), [], 'links without /new on the login page');
    await page.context().addCookies([session]);
    await page.evaluate(() => localStorage.setItem('telegram_system_session_state', 'active'));
    await page.reload();
    await page.waitForURL((url) => url.pathname === '/new/finance', { timeout: 60000 });

    // The way back, and a plain address typed by hand.
    await page.goto(ORIGIN + '/old/trash');
    await at('/trash', 'classic');
    await page.context().clearCookies({ name: 'nexeloq-design-view' });
    await page.goto(ORIGIN + '/finance');
    await at('/finance', 'classic');
    await page.getByRole('link', { name: 'Back to the new design' }).waitFor({ timeout: 60000 });
    assert.deepEqual(await page.locator('a[href^="/new"]').evaluateAll((links) => links.map((link) => link.getAttribute('href'))), ['/new/finance'],
      'the old design links to itself, except the way to the new one');

    // The new design is the default; the old one is a look at the same page and back.
    await page.context().clearCookies({ name: 'nexeloq-design-choice' });
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(ORIGIN + '/finance?tab=overview');
      await at('/finance?tab=overview');
      // The new menu has no way to the old design: only its address opens it.
      await page.locator('[data-v2-sidebar]').waitFor({ state: 'attached' });
      assert.equal(await page.locator('a[href^="/old"]').count(), 0);
      await page.goto(ORIGIN + '/old/finance?tab=overview');
      await at('/finance?tab=overview', 'classic');
      if (width === 390) await page.getByRole('button', { name: 'Open navigation' }).click();
      await page.getByRole('link', { name: 'Back to the new design' }).click();
      await at('/finance?tab=overview');
      assert.equal((await page.context().cookies(ORIGIN)).some(({ name }) => name === 'nexeloq-design-view'), false, 'the look is over');
    }
    assert.deepEqual(problems, []);
  },
};
