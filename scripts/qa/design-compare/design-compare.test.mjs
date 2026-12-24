import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { assertDisposableDatabase, assertOutsideRepo } from './lib/guards.mjs';
import { countDiffPixels } from './lib/pixels.mjs';
import { comparePages, settle, trackRequests } from './lib/compare.mjs';
import { PAGES, SKIPPED_ROUTES } from './lib/pages.mjs';

const root = resolve(fileURLToPath(new URL('../../..', import.meta.url)));

function png(width, height, dots = []) {
  const image = new PNG({ width, height });
  image.data.fill(255);
  for (const [x, y] of dots) image.data[(y * width + x) * 4] = 0;
  return PNG.sync.write(image);
}

test('counts differing pixels, including a page that grew', () => {
  assert.equal(countDiffPixels(png(4, 4), png(4, 4)), 0);
  assert.equal(countDiffPixels(png(4, 4), png(4, 4, [[1, 1], [3, 3]])), 2);
  assert.equal(countDiffPixels(png(4, 4), png(4, 6)), 8);
});

test('settle waits until two shots in a row are identical', async () => {
  const frames = [png(2, 2, [[0, 0]]), png(2, 2, [[1, 1]]), png(2, 2), png(2, 2)];
  let taken = 0;
  const result = await settle(async () => frames[taken++], { delayMs: 0 });
  assert.equal(taken, 4);
  assert.equal(countDiffPixels(result, png(2, 2)), 0);
});

test('retakes only mismatched pages and names the ones that stay different', async () => {
  const calls = [];
  const results = await comparePages({
    pages: [{ path: '/same' }, { path: '/flaky' }, { path: '/changed' }],
    widths: [390],
    capture: async (side, page) => {
      calls.push(side + page.path);
      const seen = calls.filter((call) => call === side + page.path).length;
      const differs = side === 'branch' && (page.path === '/changed' || (page.path === '/flaky' && seen === 1));
      return png(2, 2, differs ? [[0, 0]] : []);
    },
  });
  assert.deepEqual(results.map((r) => [r.path, r.width, r.diffPixels]), [['/same', 390, 0], ['/flaky', 390, 0], ['/changed', 390, 1]]);
  assert.equal(calls.filter((call) => call.endsWith('/same')).length, 2);
  assert.equal(calls.filter((call) => call.endsWith('/flaky')).length, 4);
});

test('only a localhost e2e_* database is accepted', () => {
  assertDisposableDatabase('postgresql://u@127.0.0.1:5432/e2e_design?schema=public');
  for (const url of [undefined, 'postgresql://u@db.example.com/e2e_design', 'postgresql://u@localhost/telegram_system']) {
    assert.throws(() => assertDisposableDatabase(url), /e2e_/);
  }
});

test('v2 screenshots must go outside the repository', () => {
  assertOutsideRepo('/tmp/shots', '/work/repo');
  assertOutsideRepo('/work/repo-shots', '/work/repo');
  assert.throws(() => assertOutsideRepo('/work/repo/shots', '/work/repo'), /outside/);
});

/** Every page.tsx of the web app is either compared or skipped with a reason. */
test('no section of the site is left out', () => {
  const app = join(root, 'apps/web/src/app');
  const routes = [];
  const walk = (dir, parts) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path, name.startsWith('(') ? parts : [...parts, name]);
      else if (name === 'page.tsx') routes.push('/' + parts.join('/'));
    }
  };
  walk(app, []);
  const covered = new Set([...PAGES.map((page) => page.route ?? page.path), ...Object.keys(SKIPPED_ROUTES)]);
  assert.deepEqual(routes.filter((route) => !covered.has(route)), []);
  assert.deepEqual(Object.keys(SKIPPED_ROUTES), ['/finance/[botId]', '/health'], 'every Nexeloq page is compared');
});

test('idle wait ignores the live event stream but not ordinary requests', async () => {
  const handlers = {};
  const tab = { on: (event, handler) => { handlers[event] = handler; } };
  const request = (url) => ({ url: () => url });
  const idle = trackRequests(tab, { quietMs: 20, stepMs: 5, timeoutMs: 2000 });
  handlers.request(request('http://localhost:4000/api/operations/notifications/events/stream'));
  const slow = request('http://localhost:4000/api/accounts');
  handlers.request(slow);
  let done = false;
  const waiting = idle().then(() => { done = true; });
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(done, false);
  handlers.requestfinished(slow);
  await waiting;
});

test('a page that never stops changing is an error, not a picture to compare', async () => {
  let taken = 0;
  await assert.rejects(settle(async () => png(2, 2, [[taken++ % 2, 0]]), { delayMs: 0, attempts: 4 }), /did not stop changing/);
});

test('every section of a bot finance admin is compared', () => {
  const source = readFileSync(join(root, 'apps/web/src/components/features/telegram/telegram-bots/finance/finance-bot-admin-routes.ts'), 'utf8');
  const sections = [...source.match(/financeBotSections = \[([^\]]*)\]/)[1].matchAll(/"([a-z]+)"/g)].map((match) => match[1]);
  assert.ok(sections.length);
  const paths = PAGES.map((page) => page.path);
  assert.deepEqual(sections.filter((section) => !paths.includes('/telegram-bots/{bot}/finance/' + section)), []);
});
