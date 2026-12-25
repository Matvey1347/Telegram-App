const { API, ORIGIN, assert, eventually } = require('../lib/harness.cjs');

/** In-app links of the page that would drop the member out of the new design. */
const lostLinks = (page) => page.evaluate(() => [...document.querySelectorAll('a[href^="/"]')]
  .map((link) => link.getAttribute('href')).filter((href) => !/^\/(new|old)(?=[/?#]|$)/.test(href)));

module.exports = {
  slug: 'v2-new-address',
  name: '/new/... shows the whole site in the new design and stays in the address; plain addresses keep the old design',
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

    // Nothing is chosen in the profile: the address alone opens the new design.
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
    await tabs.getByRole('link', { name: 'Limits' }).click();
    await at('/new/ai?from=link&tab=limits');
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
    // Leave the app first: a request of the open page answered 401 would redirect and abort the next goto.
    // A static file of the same origin: on about:blank the harness init script may not read localStorage.
    await page.goto(ORIGIN + '/sw.js');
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
    await page.context().clearCookies({ name: 'nexeloq-design-override' });
    await page.goto(ORIGIN + '/finance');
    await at('/finance', 'classic');
    assert.equal(await page.locator('a[href^="/new"]').count(), 0, 'the old design links to itself');
    assert.deepEqual(problems, []);
  },
};
