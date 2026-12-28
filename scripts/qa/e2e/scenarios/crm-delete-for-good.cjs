const { mkdirSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { ORIGIN, assert, eventually } = require('../lib/harness.cjs');

// E2E_DEBUG=1 keeps screenshots of each step for a visual check.
const shots = process.env.E2E_DEBUG ? join(tmpdir(), 'nexeloq-e2e-crm-delete') : null;
async function shot(page, name) {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: join(shots, name + '.png') });
}

module.exports = {
  slug: 'crm-delete-for-good',
  name: 'CRM: a deleted conversation leaves Nexeloq, stays blocked, and can be allowed again in settings',
  fixtures: { channels: ['Alpha'], adProducts: false, locale: 'ru' },
  async run({ page, db, workspaceId }) {
    const account = await db.telegramUserAccountIntegration.findFirstOrThrow({ where: { workspaceId } });
    const chat = async (telegramUserId, displayName, text) => {
      const contact = await db.telegramAdvertiser.create({ data: { workspaceId, displayName, telegramUsername: 'buyer' + telegramUserId } });
      const peer = await db.telegramCrmPeer.create({ data: { workspaceId, telegramUserId, contactId: contact.id, username: 'buyer' + telegramUserId, firstName: displayName } });
      const sentAt = new Date(Date.now() - 3600_000);
      const conversation = await db.telegramCrmConversation.create({
        data: {
          workspaceId, telegramCrmPeerId: peer.id, contactId: contact.id, mtprotoAccountId: account.id, telegramDialogId: telegramUserId,
          lastMessageAt: sentAt, lastInboundAt: sentAt, inboundMessageCount: 1, readState: 'READ',
          messages: { create: { telegramMessageId: '10', telegramMessageIdNumeric: 10, direction: 'INBOUND', origin: 'TELEGRAM_SYNC', text, sentAt } },
        },
      });
      return { contact, conversation };
    };
    const removed = await chat('700001', 'Ольга Реклама', 'Сколько стоит размещение?');
    await chat('700002', 'Пётр Сосед', 'Добрый день');
    const sale = await db.telegramAdSale.create({ data: { workspaceId, advertiserName: 'Ольга Реклама', settlementCurrency: 'USD', advertiserId: removed.contact.id } });

    await page.goto(`${ORIGIN}/ad-sales/inbox`);
    const row = page.getByRole('option', { name: /Ольга Реклама/ });
    await row.waitFor({ timeout: 60000 });
    await row.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Удалить переписку' }).click();
    const dialog = page.getByRole('dialog', { name: 'Удалить переписку' });
    await dialog.getByText('Переписка удалится из Nexeloq и больше не будет подтягиваться. В Telegram она останется.').waitFor();
    assert.equal(await dialog.getByRole('checkbox').count(), 0, 'nothing is deleted in Telegram, so there is nothing to choose');
    await shot(page, '1-confirm');
    await dialog.getByRole('button', { name: 'Удалить переписку' }).click();
    await page.getByText('Переписка удалена').waitFor();
    await row.waitFor({ state: 'detached' });
    await page.getByRole('option', { name: /Пётр Сосед/ }).waitFor();
    await shot(page, '2-removed');

    assert.equal(await db.telegramCrmConversation.count({ where: { id: removed.conversation.id } }), 0, 'conversation is gone');
    assert.equal(await db.telegramCrmMessage.count({ where: { conversationId: removed.conversation.id } }), 0, 'messages are gone');
    assert.ok(await db.telegramAdvertiser.findUnique({ where: { id: removed.contact.id } }), 'the ad client stays');
    assert.equal((await db.telegramAdSale.findUnique({ where: { id: sale.id } })).advertiserId, removed.contact.id, 'the sale stays with its client');
    const block = await db.telegramCrmBlockedChat.findFirstOrThrow({ where: { workspaceId } });
    assert.equal(block.telegramUserId, '700001');
    assert.equal(block.allowedAt, null);

    await page.reload();
    await page.getByRole('option', { name: /Пётр Сосед/ }).waitFor({ timeout: 60000 });
    assert.equal(await page.getByRole('option', { name: /Ольга Реклама/ }).count(), 0, 'the chat stays away after a reload');

    await page.goto(`${ORIGIN}/ad-sales/settings`);
    const section = page.getByRole('region', { name: 'Удалённые переписки' });
    await section.getByText('Ольга Реклама').waitFor({ timeout: 60000 });
    await shot(page, '3-settings-list');
    await section.getByRole('button', { name: 'Разрешить снова' }).click();
    await section.getByText('Удалённых переписок нет.').waitFor();
    await shot(page, '4-allowed-again');
    await eventually(() => db.telegramCrmBlockedChat.findUnique({ where: { id: block.id } }), (saved) => Boolean(saved?.allowedAt), 'the chat to be allowed again');
  },
};
