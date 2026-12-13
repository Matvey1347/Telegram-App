const { ORIGIN, assert, addDays, dayKey } = require('../lib/harness.cjs');
const { seedGroshlyProfile, signIn, proxyFinanceApi } = require('../lib/groshly.cjs');

async function seedPayment(ctx) {
  const { db, marker } = ctx;
  const { bot, profile } = await seedGroshlyProfile(ctx);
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
    await proxyFinanceApi(page, ORIGIN);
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
