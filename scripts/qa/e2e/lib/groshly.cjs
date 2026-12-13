const { createHash, randomBytes } = require('node:crypto');
const { API, assert } = require('./harness.cjs');

async function seedGroshlyProfile({ db, marker, workspaceId }) {
  // A dormant bot and a user without a chat keep the fixture offline.
  const bot = await db.telegramBotIntegration.create({
    data: { workspaceId, label: marker, applicationType: 'FINANCE', isActive: false },
  });
  const user = await db.telegramBotUser.create({
    data: { workspaceId, botIntegrationId: bot.id, telegramUserId: '1' },
  });
  const profile = await db.financeProfile.create({
    data: {
      botIntegrationId: bot.id, telegramBotUserId: user.id,
      locale: 'en', defaultCurrency: 'USD', timezone: 'UTC', onboardingCompletedAt: new Date(),
    },
  });
  return { bot, profile };
}

async function signIn(page, db, botId, profileId) {
  // Seed the one-time transfer normally issued by the Mini App. Its real
  // consume endpoint sets the browser session cookie used through reload.
  const token = randomBytes(32).toString('base64url');
  await db.financeConsumerTransfer.create({
    data: {
      profileId, tokenHash: createHash('sha256').update(token).digest('hex'),
      expiresAt: new Date(Date.now() + 60_000),
    },
  });
  const response = await page.request.post(API + '/finance-bots/' + botId + '/auth/transfer/consume', {
    headers: { 'x-finance-consumer-request': '1' },
    data: { token },
  });
  assert.equal(response.status(), 201, 'Groshly session transfer failed');
}

async function proxyFinanceApi(page, origin) {
  // The test web build uses Groshly's default same-origin API path. Forward
  // it to the real local API, like the production reverse proxy does.
  await page.route(origin + '/api/finance-bots/**', async (route) => {
    const url = new URL(route.request().url());
    const response = await route.fetch({
      url: API + url.pathname.slice('/api'.length) + url.search,
      maxRedirects: 0,
    });
    await route.fulfill({ response });
  });
}

module.exports = { seedGroshlyProfile, signIn, proxyFinanceApi };
