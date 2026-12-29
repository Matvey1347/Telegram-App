#!/usr/bin/env node
/**
 * `pnpm qa:design-compare`: the classic design of this branch must look exactly
 * like the base branch. See docs/qa/DESIGN_COMPARE.md.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { assertFree, createHosts } from '../e2e/lib/hosts.mjs';
import { comparePages, settle, trackRequests } from './lib/compare.mjs';
import { assertDisposableDatabase, assertOutsideRepo } from './lib/guards.mjs';
import { PAGES, WIDTHS } from './lib/pages.mjs';

const require = createRequire(import.meta.url);
const guard = require('../e2e/lib/api-guard.cjs');
const root = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const { values: options } = parseArgs({ options: {
  base: { type: 'string', default: 'origin/main' },
  only: { type: 'string', multiple: true },
  out: { type: 'string' },
  'skip-build': { type: 'boolean', default: false },
  'no-v2': { type: 'boolean', default: false },
} });

const databaseUrl = process.env.E2E_DATABASE_URL;
assertDisposableDatabase(databaseUrl);
const cache = join(tmpdir(), 'nexeloq-design-compare');
const out = resolve(options.out ?? join(cache, 'shots', new Date().toISOString().replace(/[:.]/g, '-')));
assertOutsideRepo(out, root);
const apiPort = guard.e2eApiPort();
// The API allows exactly these two web origins (CORS), so both builds run side by side,
// each against the API of its own commit.
const PORTS = { main: 3000, branch: 3001 };
const API_PORTS = { main: apiPort + 1, branch: apiPort };
const apiUrls = Object.fromEntries(Object.entries(API_PORTS).map(([side, port]) => [side, 'http://localhost:' + port + '/api']));
const buildEnv = { DATABASE_URL: databaseUrl, NODE_OPTIONS: '--max-old-space-size=4096' };

/** Quiet unless it fails: the API type check can run out of memory without failing the build. */
const run = (cwd, args, env = {}) => {
  try { execFileSync('pnpm', args, { cwd, env: { ...process.env, ...env }, stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 }); }
  catch (error) { throw new Error('pnpm ' + args.join(' ') + ' failed:\n' + (String(error.stdout) + error.stderr).slice(-4000)); }
};
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const log = (message) => console.log(message);

function build(dir, side) {
  // `install` runs the postinstall that builds packages/shared.
  run(dir, ['install', '--frozen-lockfile', '--prefer-offline']);
  run(dir, ['db:generate'], buildEnv);
  run(dir, ['--filter', 'api', 'build'], buildEnv);
  run(dir, ['--filter', 'web', 'build'], { NEXT_PUBLIC_API_URL: apiUrls[side] });
}

/** A detached checkout of the base commit, kept in the temp folder and reused while the commit stays. */
function baseCheckout() {
  const sha = git('rev-parse', options.base + '^{commit}');
  const dir = join(cache, 'base-' + sha.slice(0, 12));
  const ready = join(dir, '.built-api-web-' + API_PORTS.main);
  if (!existsSync(ready)) {
    log('Building ' + options.base + ' (' + sha.slice(0, 9) + ')…');
    if (!existsSync(dir)) { git('worktree', 'prune'); git('worktree', 'add', '--detach', dir, sha); }
    build(dir, 'main');
    writeFileSync(ready, sha);
  }
  return dir;
}

async function main() {
  for (const port of [...Object.values(API_PORTS), ...Object.values(PORTS)]) await assertFree(port);
  const base = baseCheckout();
  if (!options['skip-build']) {
    log('Building this branch…');
    build(root, 'branch');
  }
  const dirs = { main: base, branch: root };
  for (const [side, dir] of Object.entries(dirs)) guard.assertWebBuiltForApi(join(dir, 'apps/web'), API_PORTS[side]);
  run(root, ['db:deploy:safe'], { DATABASE_URL: databaseUrl });

  const hosts = createHosts();
  // Shared secrets: one session cookie works on both APIs.
  const secrets = { JWT_SECRET: randomBytes(24).toString('hex'), BOT_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('base64') };
  let fixtures;
  try {
    const apis = {};
    const webs = {};
    for (const [side, dir] of Object.entries(dirs)) {
      apis[side] = hosts.start(side + ' api', process.execPath, [join(dir, 'apps/api/dist/main.js')], {
        // Isolated cwd so no repository env file can leak other credentials in.
        cwd: mkdtempSync(join(tmpdir(), 'e2e-api-')),
        env: {
          PATH: process.env.PATH, NODE_ENV: 'test', PORT: String(API_PORTS[side]), DATABASE_URL: databaseUrl,
          FRONTEND_URL: 'http://localhost:' + PORTS[side], ...secrets,
        },
      });
      const cwd = join(dir, 'apps/web');
      webs[side] = hosts.start(side + ' web', process.execPath, [join(cwd, 'node_modules/next/dist/bin/next'), 'start', '-p', String(PORTS[side])], {
        cwd, env: { PATH: process.env.PATH, NEXT_PUBLIC_API_URL: apiUrls[side], NEXT_TELEMETRY_DISABLED: '1' },
      });
    }
    for (const side of Object.keys(dirs)) {
      await hosts.waitFor(apiUrls[side] + '/health', side + ' API');
      await hosts.waitFor('http://localhost:' + PORTS[side], side + ' web');
    }
    // The guard knows one web and one extra host: the branch web takes the second slot.
    Object.assign(process.env, {
      E2E_API_PORT: String(apiPort), E2E_API_PID: String(apis.branch.pid),
      E2E_WEB_PORT: String(PORTS.main), E2E_WEB_PID: String(webs.main.pid),
      E2E_GROSHLY_PORT: String(PORTS.branch), E2E_GROSHLY_PID: String(webs.branch.pid),
    });
    process.chdir(root);
    const origins = await guard.waitForVerifiedOrigins();
    guard.assertOwnedApi({ E2E_API_PORT: String(API_PORTS.main), E2E_API_PID: String(apis.main.pid) });
    origins.add(new URL(apiUrls.main).origin);
    fixtures = await require('./lib/fixtures.cjs').openFixtures();
    return await shoot(fixtures, origins);
  } finally {
    try { await fixtures?.cleanup(); } finally { hosts.stop(); }
  }
}

async function shoot(fixtures, origins) {
  const now = new Date();
  const session = (await fixtures.page.context().cookies()).find((cookie) => cookie.name === 'session');
  // Its own browser: repeatable rasterisation, else rounded corners differ by a few colour levels.
  const browser = await require('playwright-core').chromium.launch({
    executablePath: require('../e2e/lib/harness.cjs').chromePath(), headless: true,
    args: ['--disable-background-networking', '--disable-gpu', '--disable-partial-raster', '--disable-skia-runtime-opts', '--num-raster-threads=1', '--force-color-profile=srgb'],
  });

  async function capture(side, page, width, appearance) {
    const origin = 'http://localhost:' + PORTS[side];
    const context = await browser.newContext({
      viewport: { width, height: width < 600 ? 844 : 980 }, deviceScaleFactor: 1,
      timezoneId: 'Europe/Warsaw', locale: 'en-US', reducedMotion: 'reduce',
    });
    try {
      if (!page.public) {
        await context.addCookies([session]);
        await context.addInitScript((id) => localStorage.setItem('selected-workspace-id', id), fixtures.workspaceId);
      }
      if (appearance) await context.addCookies([{ name: 'nexeloq-design-choice', value: appearance, url: origin }]);
      await guard.guardBrowserContext(context, { origins, apiOrigin: new URL(apiUrls[side]).origin, blocked: [] });
      const tab = await context.newPage();
      // Both sides see the same "now", so dates and relative times cannot differ.
      await tab.clock.setFixedTime(now);
      const path = page.path.replace(/\{(\w+)\}/g, (_, record) => fixtures.ids[record]);
      const idle = trackRequests(tab);
      await tab.goto(origin + path, { waitUntil: 'load' });
      await idle();
      await fitContent(tab);
      const picture = await settle(() => tab.screenshot({ fullPage: true, animations: 'disabled', caret: 'hide' }));
      if (!page.public && new URL(tab.url()).pathname === '/login') throw new Error(side + ' sent the signed-in user to /login');
      return picture;
    } finally { await context.close(); }
  }

  const pages = PAGES.filter((page) => !options.only || options.only.includes(page.path));
  if (!pages.length) throw new Error('--only matched no page');
  const save = (folder, page, width, suffix, picture) => {
    mkdirSync(join(out, folder), { recursive: true });
    const name = page.path.replace(/[{}]/g, '').split('/').filter(Boolean).join('_') || 'home';
    writeFileSync(join(out, folder, name + '-' + width + suffix + '.png'), picture);
  };

  const results = await comparePages({
    pages, widths: WIDTHS, capture,
    onResult(result, page) {
      log((result.error ? 'ERROR ' + result.error : String(result.diffPixels)) + '\t' + result.width + '\t' + result.path);
      if (result.diffPixels) for (const side of ['main', 'branch']) save('diff', page, result.width, '-' + side, result[side]);
    },
  });

  const missed = [];
  if (!options['no-v2']) {
    for (const theme of ['light', 'dark']) {
      for (const page of pages) {
        for (const width of WIDTHS) {
          try { save('v2-' + theme, page, width, '', await capture('branch', page, width, 'v2.' + theme)); }
          catch (error) {
            missed.push('v2.' + theme + ' ' + page.path + ' @' + width);
            log('ERROR v2.' + theme + ' ' + width + ' ' + page.path + ': ' + error.message.split('\n')[0]);
          }
        }
      }
    }
  }
  await browser.close();
  return { results, missed };
}

/** The app may scroll inside a panel: make the window tall enough to hold it. */
async function fitContent(tab) {
  const hidden = await tab.evaluate(() => Math.max(0, ...[...document.querySelectorAll('main, main *')]
    .filter((node) => /(auto|scroll)/.test(getComputedStyle(node).overflowY) && node.clientHeight > window.innerHeight / 2)
    .map((node) => node.scrollHeight - node.clientHeight)));
  if (!hidden) return;
  const { width, height } = tab.viewportSize();
  await tab.setViewportSize({ width, height: Math.min(height + hidden, 6000) });
}

try {
  const { results, missed } = await main();
  const failed = results.filter((result) => result.diffPixels !== 0);
  log('Screenshots: ' + out);
  log(failed.length
    ? 'FAIL: classic differs from ' + options.base + ' on ' + failed.map((r) => r.path + ' @' + r.width).join(', ')
    : 'PASS: ' + results.length + ' page shots, 0 different pixels');
  if (missed.length) log('FAIL: no v2 screenshot for ' + missed.join(', '));
  process.exit(failed.length || missed.length ? 1 : 0);
} catch (error) {
  console.error(String(error.message));
  process.exit(1);
}
