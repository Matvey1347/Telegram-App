const { createHash, randomBytes } = require('node:crypto');
const { API, ORIGIN, assert, addDays, dayKey } = require('../lib/harness.cjs');

async function seedPayment({ db, marker, workspaceId }) {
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
  const original = await db.financeAccount.create({
    data: { profileId: profile.id, name: marker + ' cash', currency: 'USD', type: 'CASH' },
  });
  const destination = await db.financeAccount.create({
    data: { profileId: profile.id, name: marker + ' bank', currency: 'EUR', type: 'CARD' },
  });
  const date = addDays(dayKey(new Date()), 14);
  const payment = await db.financeRecurringPayment.create({
    data: {
      profileId: profile.id, accountId: original.id, name: marker + ' rent',
      amount: '125.50', currency: 'USD', necessity: 'DISCRETIONARY',
      recurrence: 'MONTHLY', anchorDay: Number(date.slice(-2)),
      scheduleTimezone: 'UTC', nextOccurrenceAt: new Date(date),
    },
  });
  return { bot, profile, original, destination, payment };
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

async function openEditor(page, name) {
  await page.getByRole('heading', { name, exact: true }).waitFor();
  await page.getByRole('button', { name: 'Payment actions' }).click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  return page.getByRole('dialog', { name: 'Edit regular payment' });
}

module.exports = {
  slug: 'groshly-recurring',
  name: 'Groshly recurring payment saves a new account and required expense after reload',
  fixtures: { channels: [], adProducts: false },
  async run(ctx) {
    const { db, page } = ctx;
    const { bot, profile, original, destination, payment } = await seedPayment(ctx);
    // The test web build uses Groshly's default same-origin API path. Forward
    // it to the real local API, like the production reverse proxy does.
    await page.route(ORIGIN + '/api/finance-bots/**', async (route) => {
      const url = new URL(route.request().url());
      const response = await route.fetch({
        url: API + url.pathname.slice('/api'.length) + url.search,
        maxRedirects: 0,
      });
      await route.fulfill({ response });
    });
    await signIn(page, db, bot.id, profile.id);
    await page.goto(ORIGIN + '/finance/' + bot.id + '?screen=regular-payments');

    const editor = await openEditor(page, payment.name);
    const required = editor.getByRole('switch', { name: 'Required expense' });
    assert.equal(await required.getAttribute('aria-checked'), 'false');
    await editor.getByRole('button', { name: new RegExp(original.name) }).click();
    await editor.getByRole('option', { name: new RegExp(destination.name) }).click();
    await required.click();
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await editor.waitFor({ state: 'hidden' });

    const saved = await db.financeRecurringPayment.findUniqueOrThrow({ where: { id: payment.id } });
    assert.equal(saved.accountId, destination.id);
    assert.equal(saved.necessity, 'REQUIRED');
    assert.equal(saved.currency, destination.currency);
    assert.equal(saved.amount.toString(), payment.amount.toString());
    assert.equal(saved.nextOccurrenceAt.toISOString(), payment.nextOccurrenceAt.toISOString());

    // Reload with the same session and a cold read cache so this verifies
    // the saved server state independently of the throttled browser snapshot.
    await page.evaluate(() => localStorage.removeItem('consumer-finance-react-query-cache'));
    await page.reload();
    const reloaded = await openEditor(page, payment.name);
    await reloaded.getByRole('button', { name: new RegExp(destination.name) }).waitFor();
    assert.equal(
      await reloaded.getByRole('switch', { name: 'Required expense' }).getAttribute('aria-checked'),
      'true',
    );
  },
};
