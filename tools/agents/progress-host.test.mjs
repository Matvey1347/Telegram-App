import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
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
test('protects all content and persists immutable validated history', async () => {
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
    const second = JSON.stringify(snap('2026-12-11T10:00:00.000Z'));
    assert.equal((await post(first)).status, 204);
    assert.equal((await post(first)).status, 204);
    assert.equal((await post(JSON.stringify({ ...JSON.parse(first), tasks: [] }))).status, 409);
    assert.equal((await post(second)).status, 204);
    await new Promise(resolve => host.server.close(resolve)); host = await start(dir);
    const index = await (await request('/data/index.json', { headers: { authorization: auth } })).json();
    assert.equal(index.length, 2); assert.equal(index[0].usd, 5);
    assert.equal(await (await request(`/data/${index[0].file}`, { headers: { authorization: auth } })).text(), first);
    assert.equal(JSON.parse(await readFile(join(dir, 'index.json'), 'utf8')).length, 2);
  } finally { await new Promise(resolve => host.server.close(resolve)); await rm(dir, { recursive: true, force: true }); }
});
