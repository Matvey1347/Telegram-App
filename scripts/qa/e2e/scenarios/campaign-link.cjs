const { ORIGIN, assert, eventually } = require('../lib/harness.cjs');

module.exports = {
  slug: 'campaign-link', name: 'Ad campaign: create with an invite link, then edit',
  async run(ctx) {
    const { page, db, workspaceId, marker } = ctx;
    const channel = ctx.channels[0];
    // Registering a link needs Telegram (MTProto); the scenario starts from a synced link row.
    const url = 'https://t.me/+' + marker.replace(/[^a-z0-9]/gi, '').slice(0, 20);
    const link = await db.telegramInviteLink.create({ data: { workspaceId, telegramChannelId: channel.id, name: marker + ' link', url } });
    const title = marker + ' campaign';

    await page.goto(ORIGIN + '/ad-campaigns');
    const create = page.getByRole('button', { name: 'Create campaign', exact: true });
    await create.waitFor({ timeout: 60000 });
    await page.waitForTimeout(2500); // AppShell auth + persisted queries hydrate
    await create.click();
    const dialog = page.getByRole('dialog');
    await dialog.getByPlaceholder('[date] // custom campaign name').fill(title);
    await dialog.getByRole('button', { name: 'Own Telegram Channel: Select', exact: true }).click();
    await page.getByText(channel.title, { exact: true }).last().click();
    await dialog.getByRole('button', { name: /Select invite links/ }).click();
    await page.getByText(url, { exact: false }).first().click();
    await page.getByRole('button', { name: 'Close select' }).click({ position: { x: 5, y: 5 } }); // close the dropdown
    await dialog.getByRole('button', { name: /Select account/ }).click();
    await page.getByText(ctx.account.name, { exact: false }).last().click();
    await dialog.getByPlaceholder('Add later').fill('50');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();

    const campaign = await eventually(() => db.adCampaign.findFirst({ where: { workspaceId, title: { contains: marker } }, include: { inviteLinks: true } }), Boolean, 'campaign saved');
    assert.equal(campaign.telegramChannelId, channel.id);
    assert.equal(Number(campaign.price), 50);
    assert.deepEqual(campaign.inviteLinks.map((item) => item.id), [link.id], 'campaign owns the selected link');
    assert.equal((await db.telegramInviteLink.count({ where: { workspaceId, adCampaignId: campaign.id } })), 1);

    // Edit: change the amount; the link must stay attached and the row must not duplicate.
    await page.getByRole('button', { name: 'Actions for ' + campaign.title }).first().click();
    await page.getByText('Edit campaign', { exact: true }).click();
    const editor = page.getByRole('dialog');
    const amount = editor.getByPlaceholder('Add later');
    await amount.waitFor();
    await amount.fill('75');
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    const edited = await eventually(() => db.adCampaign.findUnique({ where: { id: campaign.id }, include: { inviteLinks: true } }), (row) => Number(row?.price) === 75, 'campaign edit saved');
    assert.deepEqual(edited.inviteLinks.map((item) => item.id), [link.id], 'edit keeps the link');
    assert.equal(await db.adCampaign.count({ where: { workspaceId } }), 1, 'edit must not create a second campaign');
  },
};
