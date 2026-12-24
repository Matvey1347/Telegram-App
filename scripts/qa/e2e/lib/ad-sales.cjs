/** UI helpers for the ad-sale checkout and linked deal editor. */
const { ORIGIN, assert, dayKey, eventually, chooseDate, money } = require('./harness.cjs');
const { sellAdV2 } = require('./ad-sales-v2.cjs');

const readSale = (ctx, advertiserName) => ctx.db.telegramAdSale.findFirst({
  where: { workspaceId: ctx.workspaceId, advertiserName },
  include: { placements: true, payments: { include: { transaction: true, allocations: true } } },
});

/** Sells an ad through the real checkout UI (of the scenario's design); returns the persisted sale. */
async function sellAd(ctx, order) {
  if (ctx.design === 'v2') return sellAdV2(ctx, order, readSale);
  const { advertiser, channelTitles, dates, paidDay, total } = order;
  const { page } = ctx;
  await page.goto(ORIGIN + '/ad-sales/sales');
  const sell = page.getByRole('button', { name: 'Sell ad', exact: true });
  await sell.waitFor({ timeout: 60000 });
  await page.waitForTimeout(2500); // AppShell auth + persisted queries hydrate
  await sell.click();
  await page.getByText('New ad sale', { exact: true }).waitFor({ timeout: 60000 });
  const source = page.getByRole('group', { name: 'Channel source' });
  await source.getByRole('button', { name: 'Channels', exact: true }).waitFor({ state: 'visible' });
  await page.getByRole('switch', { name: 'Advertising post' }).click();
  await page.waitForTimeout(350);
  await source.getByRole('button', { name: 'Channels', exact: true }).click();
  const channelTrigger = page.getByText('Placement source', { exact: true }).locator('../..').locator('button').last();
  await channelTrigger.click();
  for (const title of channelTitles) {
    if (!(await page.getByText(title, { exact: true }).first().isVisible())) await channelTrigger.click();
    await page.getByText(title, { exact: true }).first().click();
    await page.waitForTimeout(350);
  }
  await page.getByText('Client and sale origin', { exact: true }).click();
  await page.getByLabel('Telegram username').fill(advertiser);
  await page.getByText('Financial account*', { exact: true }).locator('..').getByRole('button').click();
  await page.getByRole('button', { name: new RegExp(ctx.account.name + ' \\(USD\\)') }).last().click();
  const placementDate = page.locator('#ad-sale-date-to-add').locator('..').getByRole('button');
  await chooseDate(page, placementDate, dates[0]);
  if (dates.length > 1) {
    await page.getByRole('button', { name: 'Add multiple dates' }).click();
    for (const date of dates.slice(1)) {
      await chooseDate(page, placementDate, date);
      await page.getByRole('button', { name: 'Add date', exact: true }).click();
    }
  }
  await chooseDate(page, page.getByRole('button', { name: 'Select Payment date' }), paidDay);
  await page.getByLabel('Payment time').fill('09:00');
  await page.getByText(new RegExp('Recommended price for ' + channelTitles.length * dates.length + ' placement')).waitFor({ timeout: 30000 });
  await page.getByRole('textbox', { name: 'Sale total', exact: true }).fill(String(total));
  await page.getByRole('button', { name: 'Create sale', exact: true }).click({ timeout: 30000 });
  const sale = await eventually(() => readSale(ctx, advertiser), (value) => value?.payments.length === 1, 'checkout sale and receipt');
  await page.getByText('New ad sale', { exact: true }).waitFor({ state: 'hidden', timeout: 30000 });
  return sale;
}

/** Finance list → transaction edit → linked deal page. */
async function openDealFromFinance(ctx, sale) {
  const { page } = ctx;
  await page.goto(ORIGIN + '/finance');
  await page.getByRole('heading', { name: 'Finance', exact: true }).waitFor({ timeout: 60000 });
  const row = page.locator('[data-finance-row="transaction"]').filter({ hasText: sale.payments[0].transaction.description });
  await row.waitFor({ timeout: 60000 });
  await row.getByText(/Revenue:/).waitFor(); // deal link data has loaded
  const dialog = page.getByRole('dialog');
  // The row re-renders while queries settle, so a first click can be lost; a repeated one is
  // short, because the dialog of the first may open meanwhile and cover the row.
  await eventually(async () => {
    if (!(await dialog.isVisible())) await row.getByRole('button', { name: 'Edit transaction' }).click({ timeout: 2000 }).catch(() => {});
    return dialog.getByText('Linked advertising deal', { exact: true }).isVisible();
  }, Boolean, 'transaction dialog with linked deal');
  await dialog.getByRole('link', { name: sale.title ?? 'Ad sale' }).click();
  await page.waitForURL(/ad-sales\/sales\?saleId=/);
  await page.getByText('Finance transaction', { exact: true }).waitFor({ timeout: 30000 });
}

module.exports = { readSale, sellAd, openDealFromFinance, assert, dayKey, money };
