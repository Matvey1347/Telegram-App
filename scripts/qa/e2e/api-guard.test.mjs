import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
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
  assert.throws(() => guard.assertOwnedApi({ E2E_API_PORT: '4999' }, { listeners: () => [111] }), /E2E_API_PID is not set/);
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

test('browser may reach only the E2E API, web and Groshly origins', () => {
  const origins = guard.allowedLoopbackOrigins({ E2E_API_PORT: '4310', E2E_WEB_PORT: '3100' });
  assert.deepEqual([...origins].sort(), ['http://localhost:3001', 'http://localhost:3100', 'http://localhost:4310']);
  assert.ok(!origins.has('http://127.0.0.1:4310') && !origins.has('http://localhost:4000'));
});

test('stack and harness take the API port from E2E_API_PORT only', () => {
  for (const file of ['stack.mjs', 'lib/harness.cjs']) {
    const source = readFileSync(new URL('./' + file, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /localhost:4000|assertFree\(4000\)|PORT: '4000'/, file);
  }
});
