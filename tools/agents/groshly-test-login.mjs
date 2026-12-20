#!/usr/bin/env node
// Groshly browser login as the TEST admin (@tgManage770), no owner involved.
// Flow: the Groshly web page asks for a `finlogin_<token>` challenge; the CRM of
// workspace Test (Test Agent) sends `/start finlogin_<token>` to the Groshly bot
// from the connected MTProto account; the page picks up the approval.
// Credentials are read from .env.users inside this process and never printed.
import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const unquote = v => v.trim().replace(/^(["'])(.*)\1$/, '$2');
const field = (block, key) => unquote(block.match(new RegExp(`^${key}=(.*)$`, 'm'))?.[1] ?? '');

export function parseTestEnv(text) {
  const agent = text.split('# Test Agent')[1];
  if (!agent) throw new Error('Test Agent section is missing in .env.users');
  const test = text.split('# test профиль')[1]?.split('\n\n')[0] ?? '';
  const out = {
    email: field(agent, 'login'),
    password: field(agent, 'password'),
    workspaceId: field(text, 'TEST_WORKSPACE_ID'),
    username: field(test, 'login').replace(/^@/, ''),
  };
  for (const [k, v] of Object.entries(out)) if (!v) throw new Error(`.env.users: ${k} is empty`);
  return out;
}

export function botFromLoginUrl(url) {
  const m = /t\.me\/([^/?]+)\?start=finlogin_([\w-]+)/.exec(url);
  if (!m) throw new Error('Unexpected finlogin challenge link');
  return { bot: m[1], token: m[2] };
}

export function assertTestAdmin(profile, expected) {
  const got = profile?.telegramUser?.username;
  if (got?.toLowerCase() !== expected.toLowerCase()) {
    throw new Error('Session is not the test admin: stopping, nothing saved');
  }
}

async function nexeloq(api, env, path, init = {}, token) {
  const res = await fetch(`${api}${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json', 'x-workspace-id': env.workspaceId,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    const why = await res.json().then(j => [j.code, j.message].flat().join(" "), () => '');
    throw new Error(`Nexeloq API ${init.method ?? 'GET'} ${path.split('?')[0]} -> ${res.status} ${String(why).slice(0, 160)}`);
  }
  return res.json();
}

/** Sends `/start finlogin_<token>` to the bot through the Test workspace CRM (MTProto @tgManage770). */
async function sendStart(api, env, { bot, token }) {
  const { accessToken } = await nexeloq(api, env, '/auth/login', {
    method: 'POST', body: JSON.stringify({ email: env.email, password: env.password }),
  });
  for (let page = 1; page <= 5; page += 1) {
    const inbox = await nexeloq(api, env, `/telegram-crm/inbox?pageSize=100&page=${page}`, {}, accessToken);
    const rows = inbox.items ?? inbox.data ?? [];
    for (const row of rows) {
      if (row.peer?.username?.toLowerCase() !== bot.toLowerCase()) continue;
      const chat = row.conversations?.find(c => c.account?.username?.toLowerCase() === env.username.toLowerCase());
      if (!chat) continue;
      await nexeloq(api, env, `/telegram-crm/conversations/${chat.id}/messages`, {
        method: 'POST',
        body: JSON.stringify({ text: `/start finlogin_${token}`, clientIdempotencyKey: `groshly-login-${randomUUID()}` }),
      }, accessToken);
      return;
    }
    if (rows.length < 100) break;
  }
  throw new Error(`No Test workspace CRM chat between @${env.username} and the Groshly bot`);
}

async function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const envFile = [process.env.ENV_USERS_FILE, join(root, '.env.users'), join(homedir(), 'Documents/Telegram-App/.env.users')]
    .find(f => f && existsSync(f));
  if (!envFile) throw new Error('.env.users not found (set ENV_USERS_FILE)');
  const env = parseTestEnv(readFileSync(envFile, 'utf8'));
  const api = process.env.NEXELOQ_API_URL ?? 'https://api.nexeloq.com/api';
  const site = process.env.GROSHLY_URL ?? 'https://groshly.nexeloq.com';
  const out = process.env.GROSHLY_STORAGE ?? join(homedir(), '.config/nexeloq-agents/groshly-test-storage.json');
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ channel: 'chrome', headless: true }); // fresh profile, nothing shared
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    page.on('popup', p => void p.close().catch(() => {})); // the t.me link is not needed
    const challengeResponse = page.waitForResponse(r => r.request().method() === 'POST' && /\/auth\/browser-challenge$/.test(r.url()), { timeout: 60_000 });
    await page.goto(`${site}/login`, { waitUntil: 'domcontentloaded' });
    const challengeRes = await challengeResponse;
    const challenge = await challengeRes.json();
    await page.locator('a.groshly-login-button').click({ timeout: 30_000 }); // starts approval polling
    await sendStart(api, env, botFromLoginUrl(challenge.loginUrl));
    const sessionUrl = challengeRes.url().replace(/auth\/browser-challenge$/, 'auth/session');
    let profile = null;
    for (let i = 0; i < 40 && !profile; i += 1) {
      await page.waitForTimeout(1500);
      const state = await (await context.request.get(sessionUrl)).json();
      if (state.authenticated) profile = state.profile;
    }
    if (!profile) throw new Error('Groshly did not confirm the login within 60 s');
    assertTestAdmin(profile, env.username);
    await page.goto(site, { waitUntil: 'networkidle' });
    mkdirSync(dirname(out), { recursive: true, mode: 0o700 });
    writeFileSync(out, JSON.stringify(await context.storageState()), { mode: 0o600 });
    chmodSync(out, 0o600);
    console.log(`OK, залогинен как тестовый админ ${profile.telegramUser.displayName}`);
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(e => { console.error(`FAIL: ${e.message}`); process.exit(1); });
}
