/**
 * Shared harness for owner-flow browser scenarios. Each scenario gets its own
 * synthetic workspace (unique marker), a blocked-network browser and cleanup.
 * Only the disposable localhost `e2e_*` database is ever touched.
 */
const { createRequire } = require('node:module');
const { randomBytes } = require('node:crypto');
const assert = require('node:assert/strict');
const { existsSync } = require('node:fs');
const { assertOwnedApi, e2eApiBase, allowedLoopbackOrigins } = require('./api-guard.cjs');
const root = process.cwd();

// Loaded after the API ownership check so a refused run touches nothing else.
function dependencies() {
  const req = createRequire(root + '/package.json');
  const apiReq = createRequire(root + '/apps/api/package.json');
  return {
    chromium: req('playwright-core').chromium,
    PrismaClient: apiReq('@prisma/client').PrismaClient,
    PrismaPg: apiReq('@prisma/adapter-pg').PrismaPg,
  };
}

const API = e2eApiBase();
const ORIGIN = 'http://localhost:' + (process.env.E2E_WEB_PORT ?? '3000');
const GROSHLY = 'http://localhost:' + (process.env.E2E_GROSHLY_PORT ?? '3001');
const TIMEZONE = 'Europe/Warsaw';

function databaseUrl() {
  const url = new URL(process.env.E2E_DATABASE_URL ?? 'file:///missing');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !/^\/e2e_[a-z0-9_]+$/.test(url.pathname)) {
    throw new Error('E2E_DATABASE_URL must target a disposable localhost e2e_* database.');
  }
  return url.toString();
}

function chromePath() {
  const candidates = [process.env.QA_CHROMIUM_EXECUTABLE, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'];
  const found = candidates.find((path) => path && existsSync(path));
  if (!found) throw new Error('No Chrome found; set QA_CHROMIUM_EXECUTABLE.');
  return found;
}

const dayKey = (date) => new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
const addDays = (key, delta) => new Date(Date.parse(key + 'T12:00:00Z') + delta * 86400000).toISOString().slice(0, 10);
const money = (value) => Number(value);

async function eventually(read, predicate, label) {
  for (let attempt = 0; attempt < 80; attempt++) {
    const result = await read();
    if (predicate(result)) return result;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('Timed out waiting for ' + label);
}

/** Picks a day in the app's date popup that opens from `trigger`. */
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
  const buttons = popup.getByRole('button', { name: new RegExp('^' + target.getUTCDate() + '( \\(Today\\))?$') });
  for (const button of await buttons.all()) {
    if (!((await button.getAttribute('class')) ?? '').includes('text-neutral-500')) { await button.click(); return; }
  }
  throw new Error('Date not available: ' + iso);
}

/**
 * Opens a scenario context: registered synthetic workspace, offline channel
 * fixtures (no Telegram credentials; autosync off) and a logged-in page.
 */
async function openScenario(name, { channels = ['Alpha', 'Beta'], adProducts = true } = {}) {
  const marker = 'e2e-' + name + '-' + randomBytes(3).toString('hex');
  databaseUrl();
  assertOwnedApi(); // fail closed before any registration or database access
  const { chromium, PrismaClient, PrismaPg } = dependencies();
  let browser, workspaceId;
  const blockedRequests = [];
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl() }) });
  const cleanup = async () => {
    try {
      await browser?.close();
      if (workspaceId) {
        await db.workspace.delete({ where: { id: workspaceId } });
        assert.equal(await db.workspace.count({ where: { id: workspaceId } }), 0, 'workspace cleanup failed');
      }
      assert.deepEqual(blockedRequests, [], 'browser tried to reach a non-E2E local server');
    } finally { await db.$disconnect(); }
  };
  try {
  const response = await fetch(API + '/auth/register', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: marker + '@example.test', password: randomBytes(24).toString('base64'), name: 'E2E ' + marker, workspaceName: marker, locale: 'en' }),
  });
  assert.equal(response.status, 201, 'register failed');
  const auth = await response.json();
  workspaceId = auth.workspace.id;
  const account = await db.account.create({ data: { workspaceId, name: marker + ' ledger', currency: 'USD' } });
  const channelRows = await Promise.all(channels.map((title) => db.telegramChannel.create({
    data: { workspaceId, title: marker + ' ' + title, autoSyncEnabled: false, avatarEmojiStatus: 'READY', adBaseCurrency: 'USD' },
  })));
  // Offline ownership/capability records: dormant integration, no tokens or sessions.
  const dormant = await db.telegramUserAccountIntegration.create({
    data: { workspaceId, label: marker + ' offline', apiId: '0', apiHashEncrypted: 'synthetic', apiHashIv: 'synthetic', apiHashAuthTag: 'synthetic', isActive: false, mtprotoPublishingEnabled: false },
  });
  await db.telegramChannelAdminLink.createMany({ data: channelRows.map((channel) => ({ workspaceId, telegramChannelId: channel.id, telegramUserAccountIntegrationId: dormant.id })) });
  await db.telegramChannelSourceAccess.createMany({ data: channelRows.map((channel) => ({ workspaceId, channelId: channel.id, sourceId: 'system-bot', sourceType: 'BOT', role: 'ADMIN', canPostMessages: true })) });
  if (adProducts) await db.telegramAdProduct.createMany({ data: channelRows.map((channel) => ({
    workspaceId, telegramChannelId: channel.id, name: 'E2E fixed', defaultPricingMode: 'FIXED', defaultFixedPrice: 100, minimumPrice: 100, currency: 'USD',
  })) });

  browser = await chromium.launch({ executablePath: chromePath(), headless: true, args: ['--disable-background-networking'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 980 }, timezoneId: TIMEZONE });
  await context.addCookies([{ name: 'session', value: auth.accessToken, url: new URL(API).origin, httpOnly: true, sameSite: 'Lax' }]);
  await context.addInitScript((workspaceId) => {
    localStorage.setItem('selected-workspace-id', workspaceId);
  }, workspaceId);
  // Only the E2E API/web/Groshly origins are reachable; any other loopback
  // origin (a foreign local API) is aborted and fails the scenario at cleanup.
  const allowedOrigins = allowedLoopbackOrigins();
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (['data:', 'blob:'].includes(url.protocol)) return route.continue();
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return route.abort();
    if (allowedOrigins.has(url.origin)) return route.continue();
    blockedRequests.push(route.request().method() + ' ' + url.origin);
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);

  const readApi = async (path) => {
    const result = await page.evaluate(async ({ api, path }) => {
      const r = await fetch(api + path, { credentials: 'include', headers: { 'X-Workspace-Id': localStorage.getItem('selected-workspace-id') } });
      return { status: r.status, body: await r.json() };
    }, { api: API, path });
    assert.equal(result.status, 200, path + ' -> ' + result.status);
    return result.body;
  };

  return {
    marker, db, page, workspaceId, account, channels: channelRows, readApi,
    // Removes the synthetic workspace through cascade and proves it is gone.
    cleanup,
  };
  } catch (error) {
    await cleanup().catch(() => {});
    throw error;
  }
}

module.exports = { API, ORIGIN, GROSHLY, TIMEZONE, assert, dayKey, addDays, money, eventually, chooseDate, openScenario };
