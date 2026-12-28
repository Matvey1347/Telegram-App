import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createProgressHost } from './progress-host.mjs';

const view = 'v'.repeat(40), publish = 'p'.repeat(40);
const auth = `Basic ${Buffer.from(`progress:${view}`).toString('base64')}`;
const snap = at => ({ at, tasks: [{ status: 'queued' }], accounts: [], spend: { perTask: { 1: { usd: 5 } } } });
async function start(dir) {
  const server = createProgressHost({ viewSecret: view, publishSecret: publish, dataDir: dir });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}
test('requires independent configured credentials', () => {
  assert.throws(() => createProgressHost({ dataDir: '/tmp', viewSecret: view }));
  assert.throws(() => createProgressHost({ dataDir: '/tmp', viewSecret: view, publishSecret: view }));
  assert.throws(() => createProgressHost({ dataDir: 'relative', viewSecret: view, publishSecret: publish }));
});
test('protects all content and keeps only the newest validated snapshot', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'progress-host-')); let host = await start(dir);
  const request = (path, opts) => fetch(host.url + path, opts);
  const post = data => request('/publish', { method: 'POST', headers: { authorization: `Bearer ${publish}` }, body: data });
  try {
    assert.equal((await request('/health')).status, 200);
    for (const path of ['/', '/brand/claude.svg', '/data/index.json', '/data/../progress-host.mjs']) assert.equal((await request(path)).status, 401);
    assert.equal((await request('/publish', { method: 'POST', headers: { authorization: auth }, body: '{}' })).status, 401);
    assert.equal((await request('/', { headers: { authorization: auth } })).status, 200);
    assert.equal((await request('/data/%2e%2e/progress-host.mjs', { headers: { authorization: auth } })).status, 404);
    assert.equal((await post('{}')).status, 400);
    assert.equal((await post('{')).status, 400);
    assert.equal((await post(JSON.stringify(snap('bad')))).status, 400);
    assert.equal((await post('x'.repeat(4 * 1024 * 1024 + 1))).status, 413);
    const first = JSON.stringify(snap('2026-12-10T10:00:00.000Z'));
    const second = JSON.stringify({ ...snap('2026-12-11T10:00:00.000Z'), queue: { completedCount: 7 } });
    assert.equal((await post(first)).status, 204);
    assert.equal((await post(first)).status, 204);
    assert.equal((await post(JSON.stringify({ ...JSON.parse(first), tasks: [] }))).status, 409);
    // An older snapshot left by a previous version of the host, and a crash leftover.
    await writeFile(join(dir, '2026-12-01T00-00-00.000Z.json'), '{}');
    await writeFile(join(dir, 'snapshot.1.tmp'), 'x');
    assert.equal((await post(second)).status, 204);
    assert.equal((await post(first)).status, 204);
    assert.deepEqual((await readdir(dir)).sort(), ['2026-12-11T10-00-00.000Z.json', 'index.json']);
    await new Promise(resolve => host.server.close(resolve)); host = await start(dir);
    const index = await (await request('/data/index.json', { headers: { authorization: auth } })).json();
    assert.equal(index.length, 1); assert.equal(index[0].usd, 5); assert.equal(index[0].done, 7);
    assert.equal(await (await request(`/data/${index[0].file}`, { headers: { authorization: auth } })).text(), second);
    assert.equal(JSON.parse(await readFile(join(dir, 'index.json'), 'utf8')).length, 1);
  } finally { await new Promise(resolve => host.server.close(resolve)); await rm(dir, { recursive: true, force: true }); }
});
test('email sign-in verifies against the Nexeloq API and only for allowed emails', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'progress-login-')); const calls = [];
  const fetchImpl = async (url, opts) => { const b = JSON.parse(opts.body); calls.push(b.email); return { ok: b.password === 'right-password', status: b.password === 'right-password' ? 200 : 401 }; };
  const server = createProgressHost({ viewSecret: view, publishSecret: publish, dataDir: dir, loginApiUrl: 'https://api.example.test/login', allowedEmails: 'Owner@Example.com', fetchImpl });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const login = (email, password) => fetch(url + '/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
  try {
    const page = await fetch(url + '/', { redirect: 'manual', headers: { accept: 'text/html' } });
    assert.equal(page.status, 302); assert.equal(page.headers.get('location'), '/login');
    assert.equal((await fetch(url + '/', { redirect: 'manual' })).status, 401);
    assert.match(await (await fetch(url + '/login')).text(), /type="password"/);
    assert.equal((await login('owner@example.com', 'wrong')).status, 401);
    assert.equal((await login('stranger@example.com', 'right-password')).status, 401);
    assert.deepEqual(calls, ['owner@example.com']);
    const ok = await login(' OWNER@example.com ', 'right-password');
    assert.equal(ok.status, 204);
    const cookie = ok.headers.get('set-cookie'); assert.match(cookie, /HttpOnly/); assert.match(cookie, /Secure/);
    assert.equal((await fetch(url + '/', { headers: { cookie: cookie.split(';')[0] } })).status, 200);
    assert.equal((await fetch(url + '/', { headers: { cookie: cookie.split(';')[0].slice(0, -2) + 'xx' } })).status, 401);
    for (let i = 0; i < 8; i++) await login('owner@example.com', 'wrong');
    assert.equal((await login('owner@example.com', 'right-password')).status, 429);
  } finally { await new Promise(resolve => server.close(resolve)); await rm(dir, { recursive: true, force: true }); }
});
test('home-screen icons and manifest are public so iOS can fetch them without a session', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'progress-public-')); const host = await start(dir);
  try {
    for (const [path, type] of [['/manifest.webmanifest', 'application/manifest+json'], ['/brand/progress-180.png', 'image/png'], ['/brand/progress-512.png', 'image/png']]) {
      const response = await fetch(host.url + path); assert.equal(response.status, 200); assert.equal(response.headers.get('content-type'), type);
    }
    assert.equal((await fetch(host.url + '/')).status, 401);
  } finally { await new Promise(resolve => host.server.close(resolve)); await rm(dir, { recursive: true, force: true }); }
});
