import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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

/** Server in its own process; `title` becomes its comm, like Next's `next-server (v16.4.6)`. */
async function listeningProcess(title) {
  const child = spawn(process.execPath, ['-e', "process.title=" + JSON.stringify(title) + ";const s=require('http').createServer().listen(0,()=>console.log(s.address().port));setTimeout(()=>{},60000)"], { stdio: ['ignore', 'pipe', 'ignore'] });
  servers.push({ close: () => child.kill() });
  const port = await new Promise((done) => child.stdout.once('data', (chunk) => done(Number(String(chunk).trim()))));
  return { port, pid: child.pid };
}

test('a listener whose process title has an unbalanced parenthesis (Next) is attributed to its pid', async () => {
  // Regression: on Linux, lsof 4.95 skipped `next-server (v16.4.6)`, so the web host looked absent
  // ("Nothing listens on E2E web port 3000") and CI refused to run.
  const web = await listeningProcess('next-server (v16.4.6)');
  assert.deepEqual(guard.listenerPids(web.port), [web.pid]);
  const env = { E2E_API_PORT: String(web.port), E2E_API_PID: String(web.pid) };
  guard.assertOwnedApi(env);
  assert.throws(() => guard.assertOwnedApi({ ...env, E2E_API_PID: String(web.pid + 1) }), /not the E2E API/);
});

test('procfs listener lookup: owner by pid, unreadable owner fails closed, no listener is empty', () => {
  const proc = mkdtempSync(join(tmpdir(), 'e2e-proc-'));
  mkdirSync(join(proc, 'net'));
  const row = (port, state, inode) => '   0: 00000000:' + port.toString(16).toUpperCase().padStart(4, '0') + ' 00000000:0000 ' + state + ' 00000000:00000000 00:00000000 00000000  1000 0 ' + inode + ' 1 0 100 0 0 10 0';
  const header = '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode';
  writeFileSync(join(proc, 'net/tcp'), [header, row(3000, '0A', 111), row(3001, '0A', 222), row(3002, '01', 333)].join('\n'));
  writeFileSync(join(proc, 'net/tcp6'), [header, row(3003, '0A', 444)].join('\n'));
  mkdirSync(join(proc, '97/fd'), { recursive: true });
  symlinkSync('socket:[111]', join(proc, '97/fd/18'));
  symlinkSync('pipe:[5]', join(proc, '97/fd/19'));
  mkdirSync(join(proc, '98'), { recursive: true }); // another user's process: fd directory unreadable/absent
  assert.deepEqual(guard.procListenerPids(3000, proc), [97]);
  assert.deepEqual(guard.procListenerPids(3001, proc), [guard.UNKNOWN_OWNER]); // listening, owner invisible
  assert.deepEqual(guard.procListenerPids(3002, proc), []); // established, not listening
  assert.deepEqual(guard.procListenerPids(3003, proc), [guard.UNKNOWN_OWNER]); // IPv6 table is read too
  assert.deepEqual(guard.procListenerPids(3999, proc), []);
  assert.throws(() => guard.assertOwnedApi({ E2E_API_PORT: '3001', E2E_API_PID: '97' }, { listeners: (port) => guard.procListenerPids(port, proc) }), /not the E2E API/);
});

test('procfs lookup fails closed on an unreadable socket table; only a missing tcp6 proves no IPv6', () => {
  const header = '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode';
  const ipv4Owner = '   0: 00000000:0BB8 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000 0 111 1 0 100 0 0 10 0';
  const make = () => {
    const proc = mkdtempSync(join(tmpdir(), 'e2e-proc-'));
    mkdirSync(join(proc, 'net'));
    writeFileSync(join(proc, 'net/tcp'), header + '\n' + ipv4Owner);
    mkdirSync(join(proc, '97/fd'), { recursive: true });
    symlinkSync('socket:[111]', join(proc, '97/fd/18'));
    return proc;
  };
  // Owned IPv4 listener is visible but the IPv6 table cannot be read (a directory stands in for EACCES/EIO): refuse.
  const unreadableIpv6 = make();
  mkdirSync(join(unreadableIpv6, 'net/tcp6'));
  assert.throws(() => guard.procListenerPids(3000, unreadableIpv6), /Cannot read .*net\/tcp6.*refusing/);
  assert.throws(() => guard.assertOwnedApi({ E2E_API_PORT: '3000', E2E_API_PID: '97' }, { listeners: (port) => guard.procListenerPids(port, unreadableIpv6) }), /Cannot read .*net\/tcp6/);
  // The same layout with a readable (empty) IPv6 table is accepted.
  const readableIpv6 = make();
  writeFileSync(join(readableIpv6, 'net/tcp6'), header + '\n');
  assert.deepEqual(guard.procListenerPids(3000, readableIpv6), [97]);
  // No tcp6 table at all: IPv6 is established as absent, the IPv4 owner stands.
  assert.deepEqual(guard.procListenerPids(3000, make()), [97]);
  // A missing or unreadable IPv4 table is never treated as "no listeners".
  const noIpv4 = make();
  rmSync(join(noIpv4, 'net/tcp'));
  assert.throws(() => guard.procListenerPids(3000, noIpv4), /Cannot read .*net\/tcp\b/);
  // Foreign/unknown owners stay refused alongside a readable IPv6 table.
  rmSync(join(readableIpv6, '97/fd/18'));
  assert.deepEqual(guard.procListenerPids(3000, readableIpv6), [guard.UNKNOWN_OWNER]);
});

test('bounded readiness: waits for a late listener, never for a foreign one', async () => {
  let calls = 0;
  const late = (port) => (++calls < 4 ? [] : byPort[port] ?? []);
  const origins = await guard.waitForVerifiedOrigins(owned, { listeners: late, intervalMs: 5 });
  assert.equal(origins.size, 2);
  assert.ok(calls >= 4);
  calls = 0;
  const foreign = (port) => { calls++; return port === 3100 ? [99] : byPort[port] ?? []; };
  await assert.rejects(guard.waitForVerifiedOrigins(owned, { listeners: foreign, intervalMs: 5 }), /not the E2E web/);
  assert.equal(calls, 2); // API check, then the web check: no retry on a foreign listener
  await assert.rejects(guard.waitForVerifiedOrigins(owned, { listeners: () => [], timeoutMs: 40, intervalMs: 10 }), /Nothing listens/);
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
