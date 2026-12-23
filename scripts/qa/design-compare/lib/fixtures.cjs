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
  } catch (error) {
    await ctx.cleanup().catch(() => {});
    throw error;
  }
  return ctx;
}

module.exports = { openFixtures };
