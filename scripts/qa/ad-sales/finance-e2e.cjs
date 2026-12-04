/**
 * True UI checkout and financial reconciliation on an isolated local API +
 * Next.js environment. Only bootstrap fixtures/authoritative assertions use
 * Prisma. All sale/payment/placement mutations are made through the UI.
 * No real Telegram account, token, session, or post is used.
 */
const { createRequire } = require('node:module');
const { randomBytes } = require('node:crypto');
const assert = require('node:assert/strict');
const req = createRequire(process.cwd() + '/package.json');
const apiReq = createRequire(process.cwd() + '/apps/api/package.json');
const { chromium } = req('playwright-core');
const { PrismaClient } = apiReq('@prisma/client');
const { PrismaPg } = apiReq('@prisma/adapter-pg');

const u = new URL(process.env.AD_SALES_QA_DATABASE_URL ?? 'file:///missing');
if (!['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) || !/^\/ad_sales_qa_[a-z0-9_]+$/.test(u.pathname)) {
  throw Error('AD_SALES_QA_DATABASE_URL must target a disposable localhost ad_sales_qa_* database.');
}
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: u.toString() }) });
const api = 'http://localhost:4000/api';
const origin = 'http://localhost:3000';
const unique = randomBytes(4).toString('hex');
const timezone = 'Europe/Warsaw';
const dayKey = (date) => new Intl.DateTimeFormat('en-CA', {
  timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
}).format(date);
const today = dayKey(new Date());
const addDays = (key, delta) => new Date(Date.parse(key + 'T12:00:00Z') + delta * 86400000).toISOString().slice(0, 10);
const paidDay = addDays(today, -1);
const dateA = addDays(today, 2);
const datesB = [addDays(today, 4), addDays(today, 6)];
const dateC = addDays(today, 8);
const movedC = addDays(today, 9);
const asMoney = (value) => Number(value);
const report = [];
let browser, page, stage = 'initialization';

async function eventually(read, predicate, label) {
  for (let attempt = 0; attempt < 80; attempt++) {
    const result = await read();
    if (predicate(result)) return result;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('Timed out waiting for ' + label);
}

async function chooseDate(page, trigger, iso) {
  await trigger.click();
  const popup = page.locator('[role="dialog"]').filter({ has: page.locator('.grid-cols-7') }).last();
  await popup.waitFor();
  const heading = popup.locator('p').first();
  const target = new Date(iso + 'T12:00:00Z');
  const month = target.toLocaleString('en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' });
  for (let i = 0; i < 12 && (await heading.innerText()) !== month; i++) {
    const current = new Date('1 ' + await heading.innerText());
    const wanted = new Date(target.getUTCFullYear(), target.getUTCMonth(), 1);
    await heading.locator('..').getByRole('button').nth(current < wanted ? 1 : 0).click();
  }
  assert.equal(await heading.innerText(), month);
  const day = String(target.getUTCDate());
  const buttons = popup.getByRole('button', { name: new RegExp('^' + day + '( \\(Today\\))?$') });
  for (const button of await buttons.all()) {
    const classes = (await button.getAttribute('class')) ?? '';
    if (!classes.includes('text-neutral-500')) {
      await button.click();
      assert.match(await trigger.innerText(), new RegExp(iso.split('-').reverse().join('\\.')));
      return;
    }
  }
  throw new Error('Date not available: ' + iso);
}

async function main() {
  const response = await fetch(api + '/auth/register', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: 'qa-' + unique + '@example.test',
      password: randomBytes(24).toString('base64'), name: 'Synthetic QA',
      workspaceName: 'Ad Sales QA ' + unique, locale: 'en',
    }),
  });
  assert.equal(response.status, 201, 'register failed');
  const auth = await response.json();
  const workspaceId = auth.workspace.id;
  const token = auth.accessToken;
  const accounts = await Promise.all(['QA Ledger', 'QA Reserve'].map(name => db.account.create({ data: { workspaceId, name, currency: 'USD' } })));
  const channels = await Promise.all(['Alpha', 'Beta', 'Gamma'].map(title => db.telegramChannel.create({
    data: { workspaceId, title: 'QA ' + title, autoSyncEnabled: false, avatarEmojiStatus: 'READY', adBaseCurrency: 'USD' },
  })));
  // Offline catalog ownership/capability fixture only: dormant integration has
  // no auth session, bot has no token, and all checkout posts are disabled.
  const dormant = await db.telegramUserAccountIntegration.create({
    data: { workspaceId, label: 'Offline QA ownership record', apiId: '0', apiHashEncrypted: 'synthetic', apiHashIv: 'synthetic', apiHashAuthTag: 'synthetic', isActive: false, mtprotoPublishingEnabled: false },
  });
  await db.telegramChannelAdminLink.createMany({ data: channels.map(channel => ({ workspaceId, telegramChannelId: channel.id, telegramUserAccountIntegrationId: dormant.id })) });
  await db.telegramChannelSourceAccess.createMany({ data: channels.map(channel => ({ workspaceId, channelId: channel.id, sourceId: 'system-bot', sourceType: 'BOT', role: 'ADMIN', canPostMessages: true })) });
  await db.telegramAdProduct.createMany({ data: channels.map(channel => ({
    workspaceId, telegramChannelId: channel.id, name: 'QA fixed', defaultPricingMode: 'FIXED', defaultFixedPrice: 100, minimumPrice: 100, currency: 'USD',
  })) });
  browser = await chromium.launch({
    executablePath: process.env.QA_CHROMIUM_EXECUTABLE ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    headless: true, args: ['--disable-background-networking'],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 980 }, timezoneId: timezone });
  await context.addInitScript(({ token, workspaceId }) => {
    localStorage.setItem('telegram_system_access_token', token);
    localStorage.setItem('selected-workspace-id', workspaceId);
  }, { token, workspaceId });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (['localhost', '127.0.0.1'].includes(url.hostname) || url.protocol === 'data:' || url.protocol === 'blob:') return route.continue();
    return route.abort();
  });
  page = await context.newPage();
  page.setDefaultTimeout(15000);
  async function readApi(path) {
    const q = await page.evaluate(async ({ api, path }) => {
      const response = await fetch(api + path, {
        headers: { authorization: 'Bearer ' + localStorage.getItem('telegram_system_access_token'), 'X-Workspace-Id': localStorage.getItem('selected-workspace-id') },
      });
      return { status: response.status, result: await response.json() };
    }, { api, path });
    assert.equal(q.status, 200);
    return q.result;
  }
  const readSummary = day => readApi('/dashboard/summary?dateFrom=' + day + '&dateTo=' + day);
  const readChannelRevenue = async (channelId, day) => asMoney((await readApi('/telegram-ad-sales/analytics/channels/' + channelId + '?dateFrom=' + day + '&dateTo=' + day)).revenue.totalRevenueInPrimaryCurrency);
  const readSale = (advertiserName) => db.telegramAdSale.findFirst({
    where: { workspaceId, advertiserName },
    include: { placements: true, payments: { include: { transaction: true, allocations: true } } },
  });
  function checkPayment(sale, amount, allocated) {
    assert.equal(sale.payments.length, 1);
    const payment = sale.payments[0];
    assert.equal(asMoney(payment.amount), amount);
    assert.equal(asMoney(payment.transaction.amount), amount);
    assert.equal(payment.transaction.accountId, payment.accountId);
    assert.equal(payment.transaction.date.toISOString(), payment.paidAt.toISOString());
    assert.equal(asMoney(payment.transaction.exchangeRateToPrimary), asMoney(payment.exchangeRateToPrimary));
    assert.equal(dayKey(payment.paidAt), paidDay);
    assert.equal(payment.allocations.reduce((sum, entry) => sum + asMoney(entry.amount), 0), allocated);
    return payment;
  }
  async function checkout(name, titles, dates, total) {
    await page.goto(origin + '/ad-sales/sales');
    const sell = page.getByRole('button', { name: 'Sell ad', exact: true });
    await sell.waitFor({ timeout: 60000 });
    // Wait for AppShell/client auth and persisted queries to finish hydration.
    await page.waitForTimeout(2500);
    await sell.click();
    await page.getByText('New ad sale', { exact: true }).waitFor({ timeout: 60000 });
    // Wait for the interactive checkout (before stale bootstrap/loading
    // transitions settle the mode toggle may be detached/invisible).
    const source = page.getByRole('group', { name: 'Channel source' });
    await source.getByRole('button', { name: 'Channels', exact: true }).waitFor({ state: 'visible' });
    await page.getByRole('switch', { name: 'Advertising post' }).click();
    await page.waitForTimeout(350);
    await source.getByRole('button', { name: 'Channels', exact: true }).click();
    const channelTrigger = page.getByText('Placement source', { exact: true }).locator('../..').locator('button').last();
    await channelTrigger.click();
    for (const title of titles) {
      if (!(await page.getByText(title, { exact: true }).first().isVisible())) await channelTrigger.click();
      await page.getByText(title, { exact: true }).first().click();
      // The first selection can change checkout sizing and dismiss the portal.
      await page.waitForTimeout(350);
    }
    await page.getByText('Client and sale origin', { exact: true }).click();
    await page.getByLabel('Telegram username').fill(name);
    // Choose the operating account explicitly so D genuinely changes the account.
    const accountField = page.getByText('Financial account*', { exact: true }).locator('..');
    await accountField.getByRole('button').click();
    await page.getByRole('button', { name: /QA Ledger \(USD\)/ }).last().click();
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
    const count = titles.length * dates.length;
    await page.getByText(new RegExp('Recommended price for ' + count + ' placement')).waitFor({ timeout: 30000 });
    await page.getByRole('textbox', { name: 'Sale total', exact: true }).fill(String(total));
    const submit = page.getByRole('button', { name: 'Create sale', exact: true });
    await submit.click({ timeout: 30000 });
    const sale = await eventually(() => readSale(name), value => value?.payments.length === 1, 'checkout sale and receipt');
    await page.getByText('New ad sale', { exact: true }).waitFor({ state: 'hidden', timeout: 30000 });
    assert.equal(sale.placements.length, count);
    assert.deepEqual([...new Set(sale.placements.map(placement => dayKey(placement.scheduledAt)))].sort(), [...dates].sort());
    assert.ok(sale.placements.every(placement => !placement.managedPostId && !placement.telegramPostId));
    checkPayment(sale, total, total);
    return sale;
  }
  async function financeRow(sale) {
    const tx = sale.payments[0].transaction;
    await page.goto(origin + '/finance');
    await page.getByRole('heading', { name: 'Finance', exact: true }).waitFor({ timeout: 60000 });
    const row = page.locator('[data-finance-row="transaction"]').filter({ hasText: tx.description });
    await row.waitFor({ timeout: 60000 });
    assert.match(await row.innerText(), /Revenue:/);
    assert.match(await row.innerText(), /Paid:/);
    return row;
  }
  async function openDealFromFinance(sale) {
    const row = await financeRow(sale);
    await row.getByRole('button', { name: 'Edit transaction' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByText('Linked advertising deal', { exact: true }).waitFor();
    await dialog.getByRole('link', { name: sale.title ?? 'Ad sale' }).click();
    await page.waitForURL(/ad-sales\/sales\?saleId=/);
    await page.getByText('Finance transaction', { exact: true }).waitFor({ timeout: 30000 });
  }
  async function editPaymentAmount(sale, newAmount, firstAllocationAmount, accountName) {
    await openDealFromFinance(sale);
    await page.getByRole('button', { name: 'Edit transaction', exact: true }).click();
    const paymentInput = page.getByLabel('Amount (USD)', { exact: true });
    await paymentInput.fill(String(newAmount));
    await page.getByText(/Revenue allocations ·/).click();
    await page.getByLabel(/Allocation for /).first().fill(String(firstAllocationAmount));
    if (accountName) {
      const accountField = page.getByText('Account', { exact: true }).locator('..');
      await accountField.getByRole('button').click();
      await page.getByRole('button', { name: new RegExp(accountName + ' \\(USD\\)') }).last().click();
    }
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    const next = await eventually(() => readSale(sale.advertiserName), value => asMoney(value?.payments[0]?.amount) === newAmount, 'payment amount saved');
    return next;
  }

  stage = 'A: genuine one-channel checkout';
  let a = await checkout('qaa_' + unique, ['QA Alpha'], [dateA], 100);
  const rowA = await financeRow(a);
  assert.match(await rowA.innerText(), new RegExp(dateA.split('-').reverse().join('/')));
  await rowA.getByRole('button', { name: 'Edit transaction' }).click();
  await page.getByText('Linked advertising deal', { exact: true }).waitFor();
  await page.getByLabel('Description').fill('QA single edit ' + unique);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  a = await eventually(() => readSale(a.advertiserName), value => value?.payments[0]?.transaction?.description === 'QA single edit ' + unique, 'description updated');
  assert.equal(a.payments[0].notes, a.payments[0].transaction.description);
  checkPayment(a, 100, 100);
  assert.equal((await readSummary(dateA)).advertisingRevenueForPeriod, 100);
  assert.equal((await readSummary(paidDay)).cashFlowForPeriod.income, 100);
  await page.goto(origin + '/');
  await page.getByText('Advertising revenue', { exact: false }).first().waitFor();
  report.push('A PASS: genuine checkout UI, distinct paid/placement dates, Finance modal description save, Dashboard 100');

  stage = 'B: genuine multi-channel, multi-date checkout';
  let b = await checkout('qab_' + unique, ['QA Beta', 'QA Gamma'], datesB, 400);
  const bPayment = checkPayment(b, 400, 400);
  assert.equal(bPayment.allocations.length, 4);
  assert.equal(bPayment.transaction.telegramChannelId, null);
  for (const date of datesB) {
    assert.equal((await readSummary(date)).advertisingRevenueForPeriod, 200);
    for (const channel of channels.slice(1)) assert.equal(await readChannelRevenue(channel.id, date), 100);
  }
  b = await editPaymentAmount(b, 350, 50);
  checkPayment(b, 350, 350);
  const expectedByDate = new Map();
  for (const entry of b.payments[0].allocations) {
    const placement = b.placements.find(item => item.id === entry.telegramAdSalePlacementId);
    expectedByDate.set(dayKey(placement.scheduledAt), (expectedByDate.get(dayKey(placement.scheduledAt)) ?? 0) + asMoney(entry.amount));
  }
  for (const [date, expected] of expectedByDate) {
    assert.equal((await readSummary(date)).advertisingRevenueForPeriod, expected);
    for (const channel of channels.slice(1)) {
      const allocated = b.payments[0].allocations.filter(entry => b.placements.some(p => p.id === entry.telegramAdSalePlacementId && p.telegramChannelId === channel.id && dayKey(p.scheduledAt) === date)).reduce((sum, entry) => sum + asMoney(entry.amount), 0);
      assert.equal(await readChannelRevenue(channel.id, date), allocated);
    }
  }
  assert.equal((await readSummary(paidDay)).cashFlowForPeriod.income, 450);
  report.push('B PASS: real multi-channel/multi-date checkout, four allocations, amount edited via linked deal, revenue sums and cash reconciled');

  stage = 'C: partial receipt / move / cancellation';
  let c = await checkout('qac_' + unique, ['QA Alpha'], [dateC], 150);
  c = await editPaymentAmount(c, 60, 60);
  const captured = checkPayment(c, 60, 60);
  assert.equal(asMoney(c.placements[0].agreedPrice), 150);
  await openDealFromFinance(c);
  await page.getByRole('button', { name: 'Edit placement QA Alpha', exact: true }).click();
  await chooseDate(page, page.getByRole('button', { name: 'Select Publication date' }), movedC);
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  c = await eventually(() => readSale(c.advertiserName), value => dayKey(value.placements[0].scheduledAt) === movedC, 'UI reschedule committed');
  const unchanged = checkPayment(c, 60, 60);
  assert.equal(unchanged.paidAt.toISOString(), captured.paidAt.toISOString());
  assert.equal(asMoney(unchanged.exchangeRateToPrimary), asMoney(captured.exchangeRateToPrimary));
  assert.equal((await readSummary(dateC)).advertisingRevenueForPeriod, 0);
  assert.equal((await readSummary(movedC)).advertisingRevenueForPeriod, 60);
  await openDealFromFinance(c);
  await page.getByRole('button', { name: 'Delete publications', exact: true }).click();
  c = await eventually(() => readSale(c.advertiserName), value => value.placements[0].status === 'CANCELLED', 'placement cancellation committed');
  assert.equal((await readSummary(movedC)).advertisingRevenueForPeriod, 0);
  checkPayment(c, 60, 60);
  assert.equal((await readSummary(paidDay)).cashFlowForPeriod.income, 510);
  report.push('C PASS: partial 60/150; UI reschedule retains paidAt and rate, cancellation removes recognition but retains cash');

  stage = 'D: mobile linked payment edit/account and reload';
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(b.payments[0].accountId, accounts.find(item => item.name === 'QA Ledger').id);
  b = await editPaymentAmount(b, 340, 40, 'QA Reserve');
  const d = checkPayment(b, 340, 340);
  assert.equal(d.accountId, accounts.find(item => item.name === 'QA Reserve').id);
  const mobile = await financeRow(b);
  await mobile.getByRole('button', { name: 'Edit transaction' }).click();
  await page.getByText('Linked advertising deal', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
  await page.reload();
  await page.locator('[data-finance-row="transaction"]').filter({ hasText: b.payments[0].transaction.description }).waitFor();
  const reloaded = await readSale(b.advertiserName);
  assert.equal(reloaded.payments[0].accountId, d.accountId);
  assert.equal((await readSummary(paidDay)).cashFlowForPeriod.income, 500);
  const ledgerRows = await db.transaction.findMany({ where: { workspaceId, deletedAt: null, type: 'income' } });
  assert.equal(ledgerRows.length, 3);
  assert.equal(ledgerRows.reduce((sum, entry) => sum + asMoney(entry.amount), 0), 500);
  report.push('D PASS: mobile Finance→deal financial edit, account switch, saved amount and reload, no duplicated cash');
  console.log(JSON.stringify({ status: 'PASS', report }));
}
main().catch(async error => {
  console.error(JSON.stringify({ status: 'FAIL', stage, message: String(error.message).slice(0, 700), report }));
  if (process.env.AD_SALES_QA_DEBUG && page) console.error((await page.locator('body').innerText()).slice(-4500));
  process.exitCode = 1;
}).finally(async () => { await browser?.close(); await db.$disconnect(); });
