import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const guard = createRequire(import.meta.url)('./lib/api-guard.cjs');
const servers = [];
after(() => servers.forEach((server) => server.close()));

/** A foreign local API: records every request it receives. */
async function foreignApi() {
  const requests = [];
  const server = createServer((request, response) => { requests.push(request.method + ' ' + request.url); response.statusCode = 201; response.end('{}'); });
  servers.push(server);
  await new Promise((done) => server.listen(0, done));
  return { port: server.address().port, requests };
}

test('E2E API port defaults to 4000 and rejects invalid values', () => {
  assert.equal(guard.e2eApiPort({}), 4000);
  assert.equal(guard.e2eApiBase({ E2E_API_PORT: '4310' }), 'http://localhost:4310/api');
  for (const bad of ['0', '80', 'abc', '70000', '4000.5', '']) assert.throws(() => guard.e2eApiPort({ E2E_API_PORT: bad }), /E2E_API_PORT/);
});

test('refuses a foreign server on the E2E port without sending it any request', async () => {
  const foreign = await foreignApi();
  const env = { E2E_API_PORT: String(foreign.port), E2E_API_PID: String(process.pid + 1) };
  assert.throws(() => guard.assertOwnedApi(env), /not the E2E API/);
  assert.deepEqual(foreign.requests, []);
});

test('accepts the API process the stack started', async () => {
  const own = await foreignApi();
  guard.assertOwnedApi({ E2E_API_PORT: String(own.port), E2E_API_PID: String(process.pid) });
});

test('refuses when any extra listener shares the port or nothing listens', () => {
  const env = { E2E_API_PORT: '4999', E2E_API_PID: '111' };
  assert.throws(() => guard.assertOwnedApi(env, { listeners: () => [111, 222] }), /not the E2E API/);
  assert.throws(() => guard.assertOwnedApi(env, { listeners: () => [] }), /Nothing listens/);
  assert.throws(() => guard.assertOwnedApi({ E2E_API_PORT: '4999' }, { listeners: () => [111] }), /E2E API pid is not set/);
});

/** Runs `openScenario` in an async child so this process keeps serving the foreign API. */
function runOpenScenario(port, ownerPid) {
  const script = "require('./scripts/qa/e2e/lib/harness.cjs').openScenario('x').then(() => process.exit(0), (e) => { console.error(e.message); process.exit(3); })";
  return new Promise((done) => {
    const child = spawn(process.execPath, ['-e', script], {
      cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH, E2E_DATABASE_URL: 'postgresql://u@127.0.0.1:5432/e2e_guard_test', E2E_API_PORT: String(port), E2E_API_PID: String(ownerPid) },
    });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('exit', (code) => done({ code, stderr }));
  });
}

test('control: an unguarded child registration is seen by the foreign API', async () => {
  const foreign = await foreignApi();
  const script = "fetch('http://localhost:" + foreign.port + "/api/auth/register', { method: 'POST' }).then(() => process.exit(0))";
  const child = spawn(process.execPath, ['-e', script], { stdio: 'ignore' });
  await new Promise((done) => child.on('exit', done));
  assert.deepEqual(foreign.requests, ['POST /api/auth/register']);
});

test('openScenario fails closed before any registration when the API is foreign', async () => {
  const foreign = await foreignApi();
  const result = await runOpenScenario(foreign.port, process.pid + 1);
  assert.equal(result.code, 3);
  assert.match(result.stderr, /not the E2E API/);
  await new Promise((done) => setTimeout(done, 300)); // let any late request arrive
  assert.deepEqual(foreign.requests, []);
});

test('web build must be confirmed for exactly the E2E API URL', () => {
  const web = mkdtempSync(join(tmpdir(), 'e2e-web-'));
  const chunk = join(web, '.next/static/chunks');
  mkdirSync(chunk, { recursive: true });
  const build = (text) => writeFileSync(join(chunk, 'app.js'), text);
  build('fetch("http://localhost:4000/api/x")');
  guard.assertWebBuiltForApi(web, 4000);
  assert.throws(() => guard.assertWebBuiltForApi(web, 4310), /not http:\/\/localhost:4310\/api/);
  build('x="http://127.0.0.1:4000/api"');
  assert.throws(() => guard.assertWebBuiltForApi(web, 4000), /127\.0\.0\.1:4000\/api/);
  build('x="http://[::1]:4000/api";y="http://localhost:4000/api"');
  assert.throws(() => guard.assertWebBuiltForApi(web, 4000), /\[::1\]/);
  build('new URL(p, "http://localhost")'); // unrelated loopback base, API URL not baked
  assert.throws(() => guard.assertWebBuiltForApi(web, 4000), /Cannot confirm/);
  assert.throws(() => guard.assertWebBuiltForApi(join(web, 'missing'), 4000), /not built/);
});

const owned = { E2E_API_PORT: '4310', E2E_API_PID: '11', E2E_WEB_PORT: '3100', E2E_WEB_PID: '12', E2E_GROSHLY_PORT: '3101' };
const byPort = { 4310: [11], 3100: [12], 3101: [13] };
const listeners = (port) => byPort[port] ?? [];

test('partial run: Groshly origin is trusted only when the stack started and owns it', () => {
  // A foreign process holds the Groshly port, but the stack did not start Groshly.
  const partial = guard.verifiedLoopbackOrigins(owned, { listeners });
  assert.deepEqual([...partial].sort(), ['http://localhost:3100', 'http://localhost:4310']);
  const full = guard.verifiedLoopbackOrigins({ ...owned, E2E_GROSHLY_PID: '13' }, { listeners });
  assert.ok(full.has('http://localhost:3101'));
  assert.throws(() => guard.verifiedLoopbackOrigins({ ...owned, E2E_GROSHLY_PID: '99' }, { listeners }), /not the E2E Groshly/);
  assert.throws(() => guard.verifiedLoopbackOrigins({ ...owned, E2E_WEB_PID: undefined }, { listeners }), /E2E web pid is not set/);
  assert.throws(() => guard.verifiedLoopbackOrigins({ ...owned, E2E_WEB_PID: '99' }, { listeners }), /not the E2E web/);
});

function chromeExecutable() {
  return [process.env.QA_CHROMIUM_EXECUTABLE, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((path) => path && existsSync(path));
}

/** Local server that records every request; `page` serves the HTML the browser loads. */
async function recorder(page = false) {
  const requests = [];
  const server = createServer((request, response) => {
    requests.push(request.method + ' ' + request.url);
    response.setHeader('access-control-allow-origin', '*');
    response.setHeader('content-type', page ? 'text/html' : 'application/json');
    response.statusCode = 200;
    response.end(page ? '<!doctype html><title>e2e</title>' : '{}');
  });
  servers.push(server);
  await new Promise((done) => server.listen(0, done));
  return { port: server.address().port, requests };
}

test('real browser: requests to a wrong API, same-origin /api and an unstarted Groshly are blocked; allowed ones still go through', async (t) => {
  const executablePath = chromeExecutable();
  if (!executablePath) return t.skip('No Chrome found (set QA_CHROMIUM_EXECUTABLE); CI has /usr/bin/google-chrome.');
  const { chromium } = createRequire(join(root, 'package.json'))('playwright-core');
  const [web, api, foreign, groshly] = [await recorder(true), await recorder(), await recorder(), await recorder(true)];
  const webOrigin = 'http://localhost:' + web.port;
  const apiOrigin = 'http://localhost:' + api.port;
  const send = (page, url, path = '/api/auth/register') => page.evaluate(
    (target) => fetch(target, { method: 'POST', mode: 'no-cors', body: 'x' }).then(() => 'sent', () => 'blocked'), url + path);
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    // Async positive control: with no guard the very same browser request reaches the foreign recorder.
    const open = await browser.newContext();
    const openPage = await open.newPage();
    await openPage.goto(webOrigin);
    assert.equal(await send(openPage, 'http://localhost:' + foreign.port), 'sent');
    assert.deepEqual(foreign.requests, ['POST /api/auth/register']);
    foreign.requests.length = 0;
    web.requests.length = 0;
    await open.close();

    const blocked = [];
    const context = await browser.newContext();
    // Partial run: only web and API are verified; Groshly is not among the origins.
    await guard.guardBrowserContext(context, { origins: new Set([webOrigin, apiOrigin]), apiOrigin, blocked });
    // A scenario's own proxy to the verified API (like the Groshly finance proxy) runs before the guard.
    const page = await context.newPage();
    await page.route(webOrigin + '/api/finance-bots/**', (route) => route.fulfill({ status: 200, body: 'proxied' }));
    await page.goto(webOrigin);
    web.requests.length = 0;
    assert.equal(await send(page, 'http://localhost:' + foreign.port), 'blocked');
    assert.equal(await send(page, 'http://127.0.0.1:' + api.port), 'blocked');
    assert.equal(await send(page, 'http://localhost:' + groshly.port, '/health'), 'blocked');
    assert.equal(await send(page, webOrigin), 'blocked'); // same-origin /api on the web port
    assert.equal(await send(page, webOrigin, '/api/finance-bots/1/x'), 'sent'); // explicit scenario proxy only
    assert.equal(await send(page, apiOrigin), 'sent'); // verified API
    await new Promise((done) => setTimeout(done, 300));
    assert.deepEqual(foreign.requests, []);
    assert.deepEqual(groshly.requests, []);
    assert.deepEqual(web.requests, []); // neither the blocked /api nor the proxied route reached the web server
    assert.deepEqual(api.requests, ['POST /api/auth/register']);
    assert.deepEqual(blocked.map((entry) => entry.replace(/:\d+/, '')).sort(), [
      'POST http://127.0.0.1/api/auth/register', 'POST http://localhost/api/auth/register', 'POST http://localhost/api/auth/register', 'POST http://localhost/health',
    ]);
  } finally { await browser.close(); }
});

test('stack and harness take the API port from E2E_API_PORT only', () => {
  for (const file of ['stack.mjs', 'lib/harness.cjs']) {
    const source = readFileSync(new URL('./' + file, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /localhost:4000|assertFree\(4000\)|PORT: '4000'/, file);
  }
});
