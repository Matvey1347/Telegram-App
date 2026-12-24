const { API, ORIGIN, assert, eventually } = require('../lib/harness.cjs');

const FINGER = 44;

module.exports = {
  slug: 'v2-channel-card',
  name: 'New design at 390 px: the corner buttons of a channel card do not overlap; without the right to edit there are no settings',
  fixtures: { channels: ['Alpha'], adProducts: false },
  async run({ page, db, workspaceId, channels: [channel] }) {
    await page.context().addCookies([{ name: 'nexeloq-appearance', value: 'v2.light', url: ORIGIN }]);
    await page.setViewportSize({ width: 390, height: 844 });
    const card = page.locator('article').filter({ hasText: channel.title });
    const setup = card.getByRole('button', { name: /^Channel setup \d+%/ });
    const dots = card.getByRole('button', { name: `Actions for ${channel.title}` });
    const settingsRow = page.getByRole('menuitem', { name: 'Channel settings' });
    const pageRow = page.getByRole('menuitem', { name: 'Channel page' });
    const title = page.getByRole('heading', { name: channel.title });
    // On the page of the channel the settings are a row of the menu in its head.
    const actions = page.getByRole('button', { name: 'Channel actions' });
    const settings = page.getByRole('menuitem', { name: 'Settings', exact: true });
    const syncRow = page.getByRole('menuitem', { name: /^(Last sync|Sync status)/ });

    await page.goto(ORIGIN + '/telegram-channels?tab=channels');
    await setup.waitFor({ timeout: 60000 });
    const [left, right] = await eventually(() => Promise.all([setup.boundingBox(), dots.boundingBox()]), (boxes) => boxes.every(Boolean), 'both corner buttons to have a place on the page');
    for (const [name, box] of [['setup', left], ['menu', right]]) {
      assert.ok(box.width >= FINGER && box.height >= FINGER, `the ${name} button is ${box.width}x${box.height}px`);
    }
    assert.ok(left.x + left.width <= right.x, `the setup button ends at ${left.x + left.width}px, the menu button starts at ${right.x}px`);
    assert.ok(right.x + right.width <= 390, `the menu button ends at ${right.x + right.width}px`);

    // The owner has the settings on the page of the channel.
    await page.goto(ORIGIN + '/telegram/channels/' + channel.id);
    await title.waitFor({ timeout: 60000 });
    await actions.click();
    await settings.waitFor();

    const role = await db.workspaceRoleDefinition.create({
      data: { workspaceId, name: 'E2E viewer', mode: 'ALLOWLIST', permissions: { create: [{ permissionKey: 'channels.view', effect: 'ALLOW' }] } },
    });
    // Two steps: the database takes the role definition away from a member who stops being the owner.
    await db.workspaceMember.updateMany({ where: { workspaceId }, data: { role: 'member' } });
    await db.workspaceMember.updateMany({ where: { workspaceId }, data: { roleDefinitionId: role.id } });

    // The role was changed past the API: neither its cached answers nor the stored ones may bring the owner back.
    await page.route(API + '/**', (route) => route.fallback({ headers: { ...route.request().headers(), 'x-bypass-response-cache': '1' } }));
    await page.addInitScript((id) => { localStorage.clear(); localStorage.setItem('selected-workspace-id', id); }, workspaceId);

    // From the menu of the card, and then by the address of the page.
    await page.goto(ORIGIN + '/telegram-channels?tab=channels');
    await card.getByRole('img', { name: /\d+%/ }).waitFor({ timeout: 30000 });
    assert.equal(await setup.count(), 0, 'the setup progress of a viewer is a button');
    await dots.click();
    await pageRow.waitFor();
    assert.equal(await settingsRow.count(), 0, 'a viewer sees "Channel settings" in the menu');
    await pageRow.click();
    await page.waitForURL('**/telegram/channels/' + channel.id);
    for (const reload of [false, true]) {
      if (reload) await page.reload();
      await title.waitFor({ timeout: 60000 });
      await actions.click();
      await syncRow.waitFor();
      assert.equal(await settings.count(), 0, 'a viewer sees "Settings" on the page of the channel');
    }
  },
};
