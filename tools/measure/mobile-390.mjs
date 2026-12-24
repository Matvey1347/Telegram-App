// Task 381: horizontal overflow at 390 px for signed-in pages. Read-only
// navigation as Test Agent (workspace Test only); nothing is created.
// Usage: node tools/measure/mobile-390.mjs <baseUrl>  (credentials come from
// .env.users inside this process and are never printed).
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const base = process.argv[2] ?? 'https://www.nexeloq.com';
const envFile = process.env.ENV_USERS ?? '.env.users';
const block = readFileSync(envFile, 'utf8').split(/# Test Agent/)[1] ?? '';
const pick = (k) => block.match(new RegExp(`^${k}=(.*)$`, 'm'))?.[1]?.trim();
const [login, password] = [pick('login'), pick('password')];
if (!login || !password) throw new Error('Test Agent credentials not found');

const pages = [
  '/dashboard', '/telegram-channels', '/ad-sales', '/ad-campaigns', '/ad-sources',
  '/promos', '/advertising-channels', '/ai-posting', '/publication-calendar',
  '/telegram-posts', '/telegram-bots', '/finance', '/transactions', '/accounts',
  '/settings', '/workspace-members', '/scheduled-tasks',
];

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
let page = await context.newPage();
await page.goto(`${base}/login`);
await page.locator('input[type="email"], input[name="email"]').first().fill(login);
await page.locator('input[type="password"]').first().fill(password);
await page.locator('button[type="submit"]').first().click();
await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30000 });

const rows = [];
for (const path of pages) {
  if (page.isClosed()) page = await context.newPage();
  await page.goto(`${base}${path}`, { waitUntil: 'networkidle' }).catch(() => {});
  await page.waitForTimeout(1500).catch(() => {});
  if (page.isClosed()) {
    rows.push({ asked: path, path: '(page closed)', scrollWidth: 0, clientWidth: 0, wide: [], overflow: false, closed: true });
    continue;
  }
  const r = await page.evaluate(() => ({
    path: location.pathname,
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    wide: [...document.querySelectorAll('body *')]
      .filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && e.getBoundingClientRect().width > 0)
      .slice(0, 3)
      .map((e) => `${e.tagName.toLowerCase()}.${String(e.className).split(' ')[0].slice(0, 30)}`),
  }));
  rows.push({ asked: path, ...r, overflow: r.scrollWidth > r.clientWidth });
}
await browser.close();
console.table(rows);
console.log(`pages=${rows.length} overflow=${rows.filter((r) => r.overflow).length} closed=${rows.filter((r) => r.closed).length}`);
