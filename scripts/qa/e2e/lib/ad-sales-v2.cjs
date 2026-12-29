/** Sells an ad through the step window of the v2 design; returns the same persisted sale as `sellAd`. */
const { ORIGIN, assert, eventually, chooseDate } = require('./harness.cjs');

async function sellAdV2(ctx, { advertiser, channelTitles, dates, paidDay, total }, readSale) {
  const { page } = ctx;
  const cookie = { name: 'nexeloq-design-choice', url: ORIGIN };
  await page.context().addCookies([{ ...cookie, value: 'v2.light' }]);
  await page.goto(ORIGIN + '/ad-sales/sales?create-new=sale');
  const window = page.locator('dialog[open]').filter({ hasText: 'Ad sale' });
  // The window ignores a double tap: for 350 ms after a new question neither the answer nor the footer reacts.
  const settle = () => page.waitForTimeout(400);
  const question = async (name) => {
    await window.getByRole('heading', { name, exact: true }).waitFor({ timeout: 60000 });
    await settle();
  };
  const next = async (name) => {
    await settle();
    await window.getByRole('button', { name }).click();
  };
  await question('Who bought it?');
  await window.getByLabel('Client', { exact: true }).fill(advertiser);
  await next('Next');
  await question('In which channels?');
  for (const title of channelTitles) await window.getByRole('checkbox', { name: title }).click();
  await next(/^Next/);
  await question('When and for how long?');
  const day = window.getByRole('region', { name: 'Day', exact: true });
  await day.getByRole('button', { name: 'Today', exact: true }).click();
  for (const date of dates) {
    const at = new Date(date + 'T00:00:00Z');
    const part = (options) => at.toLocaleString('en-GB', { ...options, timeZone: 'UTC' });
    await day.getByRole('button', { name: part({ weekday: 'short' }) + ' ' + part({ day: 'numeric' }), exact: true }).click();
  }
  // The channels of the scenario have no advertising slots, so the window does not choose a time by itself.
  await window.getByLabel('Own time', { exact: true }).fill('12:00');
  await next('Next');
  await question('How much is it?');
  await window.getByLabel('Amount', { exact: true }).fill(String(total));
  await window.getByRole('button', { name: 'Account', exact: true }).click();
  await page.getByRole('option', { name: new RegExp(ctx.account.name) }).click();
  await window.getByText(/^Paid: /).click();
  await chooseDate(page, window.getByRole('button', { name: 'Select Payment date' }), paidDay);
  await window.getByLabel('Payment time').fill('09:00');
  await next('Next');
  await question('Where is the post?');
  // The sale is recorded without a post, and it is added later in the deal.
  await window.getByRole('radio', { name: /^Add later/ }).click();
  await next('Next');
  await next('Record the sale');
  const sale = await eventually(() => readSale(ctx, advertiser), (value) => value?.payments.length === 1, 'v2 checkout sale and receipt');
  assert(sale.placements.every((placement) => placement.postPlan === 'LATER'), 'every placement remembers that its post was put off');
  await window.waitFor({ state: 'hidden', timeout: 30000 });
  // The deal editor and Finance after the sale are the classic part of the same scenario.
  await page.context().addCookies([{ ...cookie, value: 'classic.dark' }]);
  return sale;
}

module.exports = { sellAdV2 };
