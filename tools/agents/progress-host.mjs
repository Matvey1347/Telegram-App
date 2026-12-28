// Standalone private progress host. No application or database dependencies.
import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { constants } from 'node:fs';
import { access, chown, link, mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLoginGuard, hasSession, sessionCookie } from './progress-login.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const MAX_BODY = 4 * 1024 * 1024;
const MAX_HISTORY = 10000;
const namePattern = /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z\.json$/;
const assets = new Map([
  ['/', [join(here, 'progress-site/index.html'), 'text/html; charset=utf-8']],
  ['/index.html', [join(here, 'progress-site/index.html'), 'text/html; charset=utf-8']],
  ['/brand/nexeloq.png', [join(root, 'apps/web/public/brand/nexeloq-pwa-192.png'), 'image/png']],
  ['/brand/groshly.png', [join(root, 'apps/web/public/brand/groshly-icon.png'), 'image/png']],
  ...['claude.svg', 'codex.svg'].map(n => [`/brand/${n}`, [join(here, 'progress-site/brand', n), 'image/svg+xml']]),
]);
// Served without sign-in: iOS fetches the home-screen icon and manifest without cookies.
const publicAssets = new Map([
  ['/manifest.webmanifest', [join(here, 'progress-site/manifest.webmanifest'), 'application/manifest+json']],
  ...[64, 180, 192, 512].map(n => [`/brand/progress-${n}.png`, [join(here, `progress-site/brand/progress-${n}.png`), 'image/png']]),
]);
const same = (a, b) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
function configured(value) { return typeof value === 'string' && Buffer.byteLength(value) >= 32 && !/[\r\n]/.test(value); }
function snapshotName(s) {
  if (!s || typeof s !== 'object' || Array.isArray(s) || typeof s.at !== 'string' ||
      !Array.isArray(s.tasks) || s.tasks.length > 10000 || !s.tasks.every(t => t && typeof t === 'object' && typeof t.status === 'string') ||
      !s.spend || typeof s.spend !== 'object' || Array.isArray(s.spend) ||
      !Array.isArray(s.accounts) || s.accounts.length > 1000 ||
      !Number.isFinite(Date.parse(s.at)) || new Date(s.at).toISOString() !== s.at) throw new Error('invalid snapshot');
  const name = `${s.at.replaceAll(':', '-')}.json`;
  if (!namePattern.test(name)) throw new Error('invalid snapshot');
  return name;
}
function summary(s, file) {
  const rows = Object.values(s.spend.perTask ?? {});
  if (rows.length > 10000 || rows.some(r => !r || typeof r !== 'object' || (r.usd !== undefined && (typeof r.usd !== 'number' || !Number.isFinite(r.usd))))) throw new Error('invalid spend');
  const count = status => s.tasks.filter(t => t.status === status).length;
  return { file, at: s.at, done: s.queue?.completedCount ?? count('done'), accepting: count('accepting'), in_progress: count('in_progress'), queued: count('queued'), total: s.tasks.length, usd: Math.round(rows.reduce((n, r) => n + (r.usd ?? 0), 0)) };
}
async function readIndex(dir) {
  try {
    const bytes = await readFile(join(dir, 'index.json'));
    if (bytes.length > 2 * 1024 * 1024) throw new Error('invalid index');
    const index = JSON.parse(bytes);
    if (!Array.isArray(index) || index.length > MAX_HISTORY || !index.every(x => x && namePattern.test(x.file) && typeof x.at === 'string' && x.file === `${x.at.replaceAll(':', '-')}.json`) || new Set(index.map(x => x.file)).size !== index.length) throw new Error('invalid index');
    return index;
  } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
}
// Only the newest snapshot is kept, so the volume does not grow. Also removes history
// left by earlier versions and temporary files left by a crash.
async function prune(dir, latest) {
  for (const f of await readdir(dir))
    if (f !== latest && (namePattern.test(f) || f.endsWith('.tmp'))) await unlink(join(dir, f));
}
async function body(req) {
  const chunks = []; let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > MAX_BODY) throw new Error('too large'); chunks.push(chunk); }
  return Buffer.concat(chunks);
}
export function createProgressHost({ viewSecret, publishSecret, dataDir, loginApiUrl, allowedEmails, fetchImpl }) {
  if (!configured(viewSecret) || !configured(publishSecret) || same(viewSecret, publishSecret) || !dataDir || !dataDir.startsWith('/')) throw new Error('configure distinct secrets (at least 32 bytes) and an absolute data directory');
  let busy = false;
  const login = createLoginGuard({ apiUrl: loginApiUrl, allowedEmails, fetchImpl });
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Robots-Tag', 'noindex, nofollow'); res.setHeader('X-Content-Type-Options', 'nosniff');
    const end = (status, value = '') => { res.writeHead(status); res.end(value); };
    try {
      if (req.url === '/health' && req.method === 'GET') return end(200, 'ok');
      if (req.url === '/publish' && req.method === 'POST') {
        if (!same(req.headers.authorization ?? '', `Bearer ${publishSecret}`)) return end(401);
        if (busy) return end(409);
        busy = true;
        try {
          const bytes = await body(req); const snap = JSON.parse(bytes.toString('utf8')); const name = snapshotName(snap); const entry = summary(snap, name);
          await mkdir(dataDir, { recursive: true, mode: 0o700 });
          const index = await readIndex(dataDir); const latest = index.at(-1)?.file;
          if (latest && name < latest) return end(204); // older than the stored one: nothing to keep
          const path = join(dataDir, name);
          const tempSnapshot = join(dataDir, `snapshot.${process.pid}.tmp`);
          await writeFile(tempSnapshot, bytes, { mode: 0o600 });
          // Answer only after cleanup: a 409 sent before unlink finished left
          // `busy` set, so the publisher's next POST got a false 409.
          let conflict = false;
          try {
            try { await link(tempSnapshot, path); }
            catch (e) { if (e.code !== 'EEXIST') throw e; conflict = !same(await readFile(path), bytes); }
          } finally { await unlink(tempSnapshot); }
          if (conflict) return end(409);
          if (name !== latest || index.length > 1) {
            const temp = join(dataDir, `index.${process.pid}.tmp`);
            await writeFile(temp, JSON.stringify([entry]), { mode: 0o600 }); await rename(temp, join(dataDir, 'index.json'));
          }
          await prune(dataDir, name);
          return end(204);
        } finally { busy = false; }
      }
      if (publicAssets.has(req.url) && (req.method === 'GET' || req.method === 'HEAD')) {
        const [file, type] = publicAssets.get(req.url);
        res.setHeader('Content-Type', type); res.setHeader('Cache-Control', 'public, max-age=300');
        return end(200, req.method === 'HEAD' ? '' : await readFile(file));
      }
      const session = login.enabled && hasSession(viewSecret, req.headers.cookie, login.allowed);
      if (req.url === '/login' && req.method === 'GET') {
        if (!login.enabled) return end(404);
        if (session) { res.setHeader('Location', '/'); return end(302); }
        res.setHeader('Content-Type', 'text/html; charset=utf-8'); return end(200, await readFile(join(here, 'progress-site/login.html')));
      }
      if (req.url === '/login' && req.method === 'POST') {
        if (!login.enabled) return end(404);
        const forwarded = String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1).trim();
        const credentials = JSON.parse((await body(req)).toString('utf8'));
        const result = await login.verify(forwarded || req.socket.remoteAddress || '', credentials?.email, credentials?.password);
        res.setHeader('Content-Type', 'application/json');
        if (result === 'invalid' || result === 'rate' || result === 'unavailable') return end(result === 'invalid' ? 401 : result === 'rate' ? 429 : 503, JSON.stringify({ error: result }));
        res.setHeader('Set-Cookie', sessionCookie(viewSecret, result)); return end(204);
      }
      const credentials = `Basic ${Buffer.from(`progress:${viewSecret}`).toString('base64')}`;
      if (!session && !same(req.headers.authorization ?? '', credentials)) {
        if (login.enabled && req.method === 'GET' && (req.headers.accept ?? '').includes('text/html')) { res.setHeader('Location', '/login'); return end(302); }
        res.setHeader('WWW-Authenticate', 'Basic realm="Progress", charset="UTF-8"'); return end(401);
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return end(405);
      let file, type;
      if (assets.has(req.url)) [file, type] = assets.get(req.url);
      else if (req.url === '/data/index.json') { file = join(dataDir, 'index.json'); type = 'application/json'; }
      else if (req.url?.startsWith('/data/') && namePattern.test(req.url.slice(6))) {
        const name = req.url.slice(6); const index = await readIndex(dataDir);
        if (!index.some(x => x.file === name)) return end(404);
        file = join(dataDir, name); type = 'application/json';
      } else return end(404);
      const content = await readFile(file); res.setHeader('Content-Type', type); return end(200, req.method === 'HEAD' ? '' : content);
    } catch (e) { return end(e.code === 'ENOENT' ? 404 : e instanceof SyntaxError || e.message === 'invalid snapshot' || e.message === 'invalid spend' ? 400 : e.message === 'too large' ? 413 : 500); }
  });
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dataDir = process.env.PROGRESS_DATA_DIR;
  const server = createProgressHost({ viewSecret: process.env.PROGRESS_VIEW_SECRET, publishSecret: process.env.PROGRESS_PUBLISH_SECRET, dataDir, loginApiUrl: process.env.PROGRESS_LOGIN_API_URL || 'https://api.nexeloq.com/api/auth/login', allowedEmails: process.env.PROGRESS_ALLOWED_EMAILS });
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  if (process.getuid?.() === 0) {
    // Railway mounts the volume as root; only prepare the configured directory.
    await chown(dataDir, 1000, 1000);
    process.setgroups([1000]);
    process.setgid(1000);
    process.setuid(1000);
  }
  await access(dataDir, constants.R_OK | constants.W_OK | constants.X_OK);
  server.listen(Number(process.env.PORT || 3000), '0.0.0.0');
}
