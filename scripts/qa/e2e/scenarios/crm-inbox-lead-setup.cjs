const { ORIGIN, assert, eventually } = require('../lib/harness.cjs');

module.exports = {
  slug: 'crm-inbox-lead-setup',
  name: 'CRM: touch actions open the client channel and lead price settings',
  fixtures: { channels: ['Alpha'], adProducts: false, locale: 'ru' },
  async run({ page, db, workspaceId, marker }) {
    const account = await db.telegramUserAccountIntegration.findFirstOrThrow({ where: { workspaceId } });
    const contact = await db.telegramAdvertiser.create({ data: { workspaceId, displayName: marker, manualSalesStatus: 'LEADS' } });
    await db.telegramAdvertiserChannel.create({ data: { workspaceId, advertiserId: contact.id, title: marker + ' channel' } });
    const peer = await db.telegramCrmPeer.create({ data: { workspaceId, telegramUserId: '799931', contactId: contact.id, firstName: marker } });
    await db.telegramCrmConversation.create({ data: {
      workspaceId, telegramCrmPeerId: peer.id, contactId: contact.id, mtprotoAccountId: account.id,
      telegramDialogId: '799931', lastMessageAt: new Date(), readState: 'READ',
    } });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${ORIGIN}/new/ad-sales/inbox`);
    const row = page.getByRole('option', { name: new RegExp(marker) });
    await row.waitFor({ timeout: 60000 });
    await row.getByRole('img', { name: 'Не настроено' }).waitFor();
    await row.dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true, clientX: 100, clientY: 400 });
    await page.getByRole('menuitem', { name: 'Каналы и цена за заявку' }).waitFor();
    await row.dispatchEvent('pointerup', { pointerType: 'touch', isPrimary: true, clientX: 100, clientY: 400 });
    assert.equal(new URL(page.url()).searchParams.has('conversationId'), false);
    assert.equal(await page.getByRole('checkbox').count(), 0);
    await page.getByRole('menuitem', { name: 'Каналы и цена за заявку' }).click();
    const dialog = page.getByRole('dialog', { name: /Каналы и цена за заявку/ });
    await dialog.getByText(marker + ' channel').waitFor();
    await dialog.getByRole('button', { name: 'Изменить: Цена за заявку' }).click();
    await dialog.getByLabel('Цена за заявку').fill('12');
    await dialog.getByRole('button', { name: 'Сохранить цену' }).click();
    await eventually(() => db.telegramAdvertiser.findUnique({ where: { id: contact.id } }),
      (saved) => Number(saved?.leadUnitPrice) === 12, 'the client price to be saved');
    await row.getByLabel('Настроено').waitFor();
  },
};
