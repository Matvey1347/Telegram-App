/** One synthetic workspace with enough data to fill the pages; both builds read the same rows. */
const { openScenario } = require('../../e2e/lib/harness.cjs');

async function openFixtures() {
  const ctx = await openScenario('design-compare');
  const { db, workspaceId, account, channels } = ctx;
  try {
    await db.transaction.createMany({
      data: [['income', 250, 'Ad sale'], ['expense', 40, 'Design']].map(([type, amount, category], day) => ({
        workspaceId, accountId: account.id, telegramChannelId: channels[0].id, type, amount, currency: 'USD',
        amountInPrimaryCurrency: amount, exchangeRateToPrimary: 1, category, date: new Date(Date.now() - (day + 1) * 86400000),
      })),
    });
    const mine = { workspaceId };
    const network = await db.telegramChannelNetwork.create({ data: { ...mine, name: 'Network' } });
    const bot = await db.telegramBotIntegration.create({ data: { ...mine, label: 'Bot' } });
    const campaign = await db.adCampaign.create({
      data: { ...mine, telegramChannelId: channels[0].id, title: 'Campaign', price: 80, currency: 'USD', priceInPrimaryCurrency: 80, exchangeRateToPrimary: 1 },
    });
    const sale = await db.telegramAdSale.create({ data: { ...mine, advertiserName: 'Client', settlementCurrency: 'USD' } });
    const contact = await db.telegramAdvertiser.create({ data: { ...mine, displayName: 'Client' } });
    const peer = await db.telegramCrmPeer.create({ data: { ...mine, contactId: contact.id, telegramUserId: '1000001' } });
    const mtproto = await db.telegramUserAccountIntegration.findFirstOrThrow({ where: mine });
    const conversation = await db.telegramCrmConversation.create({
      data: { ...mine, contactId: contact.id, telegramCrmPeerId: peer.id, mtprotoAccountId: mtproto.id, telegramDialogId: '1000001' },
    });
    ctx.ids = {
      channel: channels[0].id, network: network.id, bot: bot.id, campaign: campaign.id,
      sale: sale.id, contact: contact.id, conversation: conversation.id,
    };
  } catch (error) {
    await ctx.cleanup().catch(() => {});
    throw error;
  }
  return ctx;
}

module.exports = { openFixtures };
