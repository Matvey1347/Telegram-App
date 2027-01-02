const { ORIGIN, assert, eventually } = require('../lib/harness.cjs');

module.exports = {
  slug: 'v2-shell',
  name: 'New design shell at 390 and 1440 px: theme, notifications, account, AI tabs, removed analytics, collapsed menu',
  async run({ page }) {
    const menu = page.locator('[data-v2-sidebar]');
    const header = page.locator('header').first();
    const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
    const at = (path) => page.waitForURL((url) => url.pathname === path, { timeout: 60000 });
    const chooseTheme = async (place, name, expected) => {
      const trigger = place.getByRole('button', { name: /^Currency, language and theme/ });
      await trigger.click();
      const popover = place.getByRole('dialog', { name: 'Currency, language and theme' });
      const box = await popover.boundingBox();
      const { width, height } = page.viewportSize();
      assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height, 'the popover fits the screen');
      await popover.getByRole('button', { name, exact: true }).click();
      await eventually(theme, (value) => value === expected, name + ' theme');
      await page.keyboard.press('Escape');
    };

    // Desktop.
    await page.goto(ORIGIN + '/new/settings');
    await menu.waitFor();
    assert.equal(await menu.getByRole('link', { name: 'Analytics' }).count(), 0);
    await page.goto(ORIGIN + '/new/analytics');
    await at('/new');
    const operations = menu.getByRole('region', { name: 'Operations' });
    await operations.getByRole('link', { name: 'AI', exact: true }).click();
    await at('/new/ai');
    const tabs = page.getByRole('navigation', { name: 'AI sections' });
    await tabs.locator('a[aria-current="page"][href="/new/ai?tab=usage"]').waitFor();
    assert.equal(await menu.locator('a[href^="/new/ai?"], a[href^="/new/ai/"]').count(), 0);
    assert.equal(await tabs.getByRole('link', { name: 'Limits' }).count(), 0);
    for (const [name, tab] of [['Agents', 'agents'], ['Settings', 'settings'], ['Spending', 'usage']]) {
      const link = tabs.getByRole('link', { name, exact: true });
      await link.click();
      await page.waitForURL(ORIGIN + '/new/ai?tab=' + tab, { timeout: 60000 });
      await link.and(tabs.locator('[aria-current="page"]')).waitFor();
    }
    await page.getByRole('button', { name: /Monthly limit/ }).click();
    await page.getByRole('dialog', { name: 'Monthly limit' }).getByRole('button', { name: 'Close' }).click();
    await chooseTheme(header, 'Dark', 'dark');
    await page.reload();
    await eventually(theme, (value) => value === 'dark', 'the theme after reload');
    await chooseTheme(header, 'Light', 'light');

    const bell = header.getByRole('button', { name: /^Notifications/ });
    await bell.click();
    const panel = page.getByRole('dialog', { name: 'Notifications' });
    await panel.getByRole('button', { name: 'Mark visible read' }).waitFor();
    assert.ok((await panel.boundingBox()).width < 400, 'desktop notifications are a side panel');
    await page.keyboard.press('Escape');

    await menu.getByRole('button', { name: 'Collapse menu' }).click();
    await page.mouse.move(900, 600);
    await eventually(async () => (await menu.boundingBox()).width, (width) => width === 68, 'the icon rail');
    await page.reload();
    await eventually(async () => (await menu.boundingBox()).width, (width) => width === 68, 'the icon rail after reload');

    // Phone.
    await page.setViewportSize({ width: 390, height: 844 });
    await bell.click();
    await panel.getByRole('link', { name: 'Notification settings' }).waitFor();
    const sheet = await page.locator('dialog .nx-sheet').boundingBox();
    assert.ok(sheet.width === 390 && sheet.height > 700, 'phone notifications are a big sheet');
    await panel.getByRole('button', { name: 'Close' }).click();
    await chooseTheme(header, 'Dark', 'dark');
    await page.getByRole('button', { name: 'Open navigation' }).click();
    assert.equal(await menu.getByRole('button', { name: /^Currency, language and theme|^Refresh data/ }).count(), 0);
    await menu.locator('a[href="/new/account"]').waitFor();
    await page.keyboard.press('Escape');
    await header.locator('a[href="/new/account"]').click();
    await at('/new/account');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scrolling');
  },
};
