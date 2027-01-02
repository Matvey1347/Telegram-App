const { ORIGIN, assert, eventually } = require('../lib/harness.cjs');

module.exports = {
  slug: 'v2-regional-client-channels',
  name: 'Client regional grid: preview, save and change primary on narrow screens',
  fixtures: { channels: [], adProducts: false, locale: 'en' },
  async run({ page, db, workspaceId, marker }) {
    await page.context().addCookies([{ name: 'nexeloq-design-choice', value: 'v2.light', url: ORIGIN }]);
    const account = await db.telegramUserAccountIntegration.findFirstOrThrow({ where: { workspaceId } });
    const contact = await db.telegramAdvertiser.create({ data: { workspaceId, displayName: marker, manualSalesStatus: 'LEADS' } });
    const peer = await db.telegramCrmPeer.create({ data: { workspaceId, telegramUserId: '9912345', contactId: contact.id, firstName: marker } });
    await db.telegramCrmConversation.create({ data: {
      workspaceId, telegramCrmPeerId: peer.id, contactId: contact.id, mtprotoAccountId: account.id,
      telegramDialogId: '9912345', lastMessageAt: new Date(), lastInboundAt: new Date(), inboundMessageCount: 1, readState: 'READ',
      messages: { create: { telegramMessageId: '10', telegramMessageIdNumeric: 10, direction: 'INBOUND', origin: 'TELEGRAM_SYNC', text: marker, sentAt: new Date() } },
    } });
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto(`${ORIGIN}/ad-sales/inbox`);
    await page.getByRole('option', { name: new RegExp(marker) }).click({ timeout: 60000 });
    await page.getByRole('button', { name: 'Open profile' }).click();
    await page.getByRole('button', { name: 'Change: Channels' }).click();
    const dialog = page.getByRole('dialog').last();
    await dialog.getByRole('button', { name: 'Add channel', exact: true }).click();
    await dialog.getByRole('button', { name: 'Several channels', exact: true }).click();
    await dialog.getByLabel('Regional channels').fill('Reporter Kyiv - https://t.me/kyiv_e2e\nReporter Sumy - https://t.me/sumy_e2e');
    await dialog.getByRole('button', { name: 'Check channels' }).click();
    await dialog.getByLabel('Region 2').waitFor({ timeout: 30000 });
    assert.equal(await dialog.getByLabel('Region 1').inputValue(), 'Kyiv');
    assert.equal(await dialog.getByLabel('Region 2').inputValue(), 'Sumy');
    assert.equal(await dialog.getByText('Not verified', { exact: false }).count(), 2);
    await dialog.getByLabel('Region 1').fill('Kyiv-' + 'long-region-name'.repeat(6));
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 800 });
      const overflow = await dialog.evaluate(el => {
        const nodes = [el, ...el.querySelectorAll('*')].filter(node => node === el || /auto|scroll/.test(getComputedStyle(node).overflowY));
        return Math.max(...nodes.map(node => node.scrollWidth - node.clientWidth));
      });
      assert.ok(overflow <= 1, `regional form has horizontal overflow at ${width}px: ${overflow}px`);
    }
    await dialog.getByLabel('Region 1').fill('Kyiv');
    await dialog.getByRole('button', { name: 'Save grid' }).click();
    const grid = await eventually(() => db.telegramAdvertiserRegionalGrid.findFirst({ where: { workspaceId, advertiserId: contact.id }, include: { entries: { orderBy: { position: 'asc' } } } }), value => value?.entries.length === 2, 'saved regional grid');
    assert.deepEqual(grid.entries.map(entry => entry.region), ['Kyiv', 'Sumy']);
    assert.deepEqual(grid.entries.map(entry => entry.isPrimary), [true, false]);
    assert.notEqual(grid.entries[0].channelId, grid.entries[1].channelId);
    await dialog.getByRole('button', { name: /^Main channel/ }).click();
    await page.getByRole('option', { name: 'Sumy' }).click();
    await eventually(() => db.telegramAdvertiserRegionalGridEntry.findMany({ where: { gridId: grid.id }, orderBy: { position: 'asc' } }), rows => rows[1]?.isPrimary, 'changed primary channel');
    await dialog.getByRole('button', { name: 'Close dialog' }).click();
    const row = page.getByRole('region', { name: 'Channels', exact: true });
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      await row.getByText('Reporter grid', { exact: true }).waitFor({ timeout: 30000 });
      assert.equal(await row.getByRole('listitem').count(), 1, `the grid is one line at ${width}px`);
    }
  },
};
