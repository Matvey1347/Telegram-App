const { ORIGIN, assert, eventually } = require('../lib/harness.cjs');

/** Issue #298: price per lead and channels belong to «Заливы» clients only; hidden values stay saved. */
module.exports = {
  slug: 'crm-lead-terms-by-status',
  name: 'CRM: price per lead and channels are shown only for a client in «Заливы» and are never lost',
  fixtures: { channels: ['Alpha'], adProducts: false, locale: 'ru' },
  async run({ page, db, workspaceId, marker }) {
    const account = await db.telegramUserAccountIntegration.findFirstOrThrow({ where: { workspaceId } });
    const contact = await db.telegramAdvertiser.create({ data: {
      workspaceId, displayName: marker, manualSalesStatus: 'VP', leadUnitPrice: 12, leadCurrency: 'UAH',
    } });
    const channel = await db.telegramAdvertiserChannel.create({ data: { workspaceId, advertiserId: contact.id, title: marker + ' channel', leadUnitPrice: 15, leadCurrency: 'UAH' } });
    const peer = await db.telegramCrmPeer.create({ data: { workspaceId, telegramUserId: '799932', contactId: contact.id, firstName: marker } });
    const chat = await db.telegramCrmConversation.create({ data: {
      workspaceId, telegramCrmPeerId: peer.id, contactId: contact.id, mtprotoAccountId: account.id,
      telegramDialogId: '799932', lastMessageAt: new Date(), readState: 'READ',
    } });
    const region = (name) => page.getByRole('region', { name, exact: true });
    const kept = async () => {
      const saved = await db.telegramAdvertiser.findUniqueOrThrow({ where: { id: contact.id }, include: { channels: true } });
      assert.equal(Number(saved.leadUnitPrice), 12);
      assert.equal(saved.leadCurrency, 'UAH');
      assert.deepEqual(saved.channels.map((row) => [row.id, Number(row.leadUnitPrice), row.archivedAt]), [[channel.id, 15, null]]);
    };
    const choose = async (name) => {
      await page.getByRole('button', { name: 'Изменить: Статус' }).click();
      await region('Статус').getByRole('button', { name, exact: true }).click();
    };

    for (const [width, height] of [[1440, 900], [390, 844]]) {
      await page.setViewportSize({ width, height });
      await page.goto(`${ORIGIN}/new/ad-sales/inbox?conversationId=${chat.id}&details=1`);
      await region('Теги').waitFor({ timeout: 60000 });
      await region('Каналы').waitFor({ state: 'detached' });
      assert.equal(await region('Цена за заявку').count(), 0);

      await choose('Заливы');
      await region('Цена за заявку').getByText('12').waitFor();
      await region('Каналы').getByText(marker + ' channel').waitFor();
      await eventually(() => db.telegramAdvertiser.findUnique({ where: { id: contact.id } }), (row) => row?.manualSalesStatus === 'LEADS', 'the client to move to «Заливы»');
      await choose('ВП');
      await region('Каналы').waitFor({ state: 'detached' });
      await region('Цена за заявку').waitFor({ state: 'detached' });
      await eventually(() => db.telegramAdvertiser.findUnique({ where: { id: contact.id } }), (row) => row?.manualSalesStatus === 'VP', 'the client to move back');
      await kept();
    }

    for (const design of ['new', 'old']) for (const [width, height] of [[1440, 900], [390, 844]]) for (const status of ['VP', 'LEADS']) {
      await db.telegramAdvertiser.update({ where: { id: contact.id }, data: { manualSalesStatus: status } });
      await page.setViewportSize({ width, height });
      await page.goto(`${ORIGIN}/${design}/ad-sales/clients/${contact.id}`);
      const dialog = page.getByRole('dialog');
      const phone = dialog.getByLabel('Телефон');
      await phone.waitFor({ timeout: 60000 });
      const terms = dialog.getByRole('group', { name: 'Каналы клиента' });
      // The classic design never had these fields.
      if (design === 'new' && status === 'LEADS') {
        await terms.waitFor();
        await dialog.getByRole('region', { name: 'Цена за заявку' }).waitFor();
      } else {
        // The fields load after the card: give them time to appear before saying they are absent.
        await page.waitForTimeout(1000);
        assert.equal(await terms.count(), 0, `${design} ${width} ${status}`);
        assert.equal(await dialog.getByText('Цена за заявку').count(), 0);
      }
      const value = `+38${width}${design.length}${status.length}`;
      await phone.fill(value);
      await dialog.locator('form button[type="submit"]').click();
      await eventually(() => db.telegramAdvertiser.findUnique({ where: { id: contact.id } }), (row) => row?.phone === value, 'the card to be saved');
      await kept();
    }
  },
};
