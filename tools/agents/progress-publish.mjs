// Publish the output of progress.mjs site --no-deploy, without deploying the app.
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const [site, endpoint, lastArg] = process.argv.slice(2);
const last = lastArg ? Number(lastArg) : Infinity; // publish only the newest N snapshots when given
const secret = process.env.PROGRESS_PUBLISH_SECRET;
if (!site || !endpoint || !secret || !endpoint.startsWith('https://')) throw new Error('usage: PROGRESS_PUBLISH_SECRET=<secret> node progress-publish.mjs <generated-site-dir> <https-origin>');
const origin = new URL(endpoint);
if (origin.origin !== endpoint.replace(/\/$/, '') || origin.username || origin.password) throw new Error('endpoint must be an HTTPS origin');
const data = join(resolve(site), 'data');
const index = JSON.parse(await readFile(join(data, 'index.json'), 'utf8'));
if (!Array.isArray(index) || index.length > 10000) throw new Error('invalid index');
for (const item of last > 0 ? index.slice(-last) : index) {
  if (!/^\d{4}-\d\d-\d\dT\d\d-\d\d(?:-\d\d\.\d{3}Z)?\.json$/.test(item.file)) throw new Error('invalid filename');
  const bytes = await readFile(join(data, item.file));
  if (bytes.length > 4 * 1024 * 1024) throw new Error('snapshot too large');
  const response = await fetch(new URL('/publish', origin), { method: 'POST', headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' }, body: bytes, redirect: 'error' });
  if (!response.ok) throw new Error(`publish failed: HTTP ${response.status}`);
}
console.log(`Published ${Math.min(index.length, last)} snapshots`);
