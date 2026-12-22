/**
 * Fail-closed isolation for the E2E API. Scenarios register synthetic
 * workspaces over HTTP, so the API on the E2E port must be the process
 * `stack.mjs` started against the disposable `e2e_*` database, never another
 * localhost server that happens to hold the port. Nothing here sends an HTTP
 * request; ownership is read from the OS listener table (/proc on Linux, lsof elsewhere).
 */
const { execFileSync } = require('node:child_process');
const { existsSync, readdirSync, readFileSync, readlinkSync, statSync } = require('node:fs');
const { join } = require('node:path');

const DEFAULT_E2E_API_PORT = 4000;

/** `E2E_API_PORT` (default 4000, CI default). Invalid values throw. */
function e2eApiPort(env = process.env) {
  const raw = env.E2E_API_PORT ?? String(DEFAULT_E2E_API_PORT);
  const port = /^\d{1,5}$/.test(raw) ? Number(raw) : NaN;
  if (!(port >= 1024 && port <= 65535)) throw new Error('E2E_API_PORT must be an integer from 1024 to 65535.');
  return port;
}

const e2eApiBase = (env = process.env) => 'http://localhost:' + e2eApiPort(env) + '/api';

/** PIDs of listeners found by `lsof` (macOS and other systems without /proc). */
function lsofListenerPids(port) {
  try {
    const out = execFileSync('lsof', ['-nP', '-iTCP:' + port, '-sTCP:LISTEN', '-t'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return out.split('\n').filter(Boolean).map(Number);
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('lsof is required to prove who owns an E2E port; cannot continue safely.');
    return []; // lsof exits 1 when nothing listens.
  }
}

const UNKNOWN_OWNER = -1;

/**
 * PIDs of listeners on Linux read straight from /proc. `lsof` is not used
 * there: lsof 4.95 skips any process whose `comm` has an unbalanced
 * parenthesis, and Next sets `process.title` to `next-server (v16.x)`, so the
 * web host was invisible on GitHub runners ("Nothing listens on E2E web port").
 * A listening socket whose owner cannot be read (another user) is reported as
 * UNKNOWN_OWNER, which never matches the expected pid, and an unreadable socket
 * table throws: fail closed.
 */
function procListenerPids(port, procRoot = '/proc') {
  const inodes = new Set();
  for (const table of ['net/tcp', 'net/tcp6']) {
    let text;
    try { text = readFileSync(join(procRoot, table), 'utf8'); } catch (error) {
      // Only a kernel without IPv6 (no tcp6 table at all) proves there are no IPv6
      // listeners; any other read failure leaves the port's owners unknown.
      if (table === 'net/tcp6' && error.code === 'ENOENT') continue;
      throw new Error('Cannot read ' + join(procRoot, table) + ' (' + (error.code ?? error.message) + '); cannot prove who owns the port, refusing to continue.');
    }
    for (const line of text.split('\n').slice(1)) {
      const columns = line.trim().split(/\s+/);
      if (columns[3] === '0A' && parseInt(columns[1].split(':')[1], 16) === port) inodes.add(columns[9]);
    }
  }
  if (!inodes.size) return [];
  const pids = new Set();
  const found = new Set();
  for (const entry of readdirSync(procRoot)) {
    if (!/^\d+$/.test(entry)) continue;
    let fds;
    try { fds = readdirSync(join(procRoot, entry, 'fd')); } catch { continue; }
    for (const fd of fds) {
      let target;
      try { target = readlinkSync(join(procRoot, entry, 'fd', fd)); } catch { continue; }
      const match = /^socket:\[(\d+)\]$/.exec(target);
      if (match && inodes.has(match[1])) { pids.add(Number(entry)); found.add(match[1]); }
    }
  }
  if ([...inodes].some((inode) => !found.has(inode))) pids.add(UNKNOWN_OWNER);
  return [...pids];
}

/** PIDs of every process listening on `port` (IPv4 and IPv6). */
function listenerPids(port) {
  return process.platform === 'linux' && existsSync('/proc/net/tcp') ? procListenerPids(port) : lsofListenerPids(port);
}

function assertOwnedListener(label, port, pidValue, listeners) {
  if (!/^[1-9]\d*$/.test(pidValue ?? '')) {
    throw new Error('The ' + label + ' pid is not set; run the scenarios through `pnpm test:e2e` so it is started and owned by the E2E stack.');
  }
  const owner = Number(pidValue);
  const pids = listeners(port);
  if (!pids.length) throw Object.assign(new Error('Nothing listens on ' + label + ' port ' + port + '; refusing to continue.'), { code: 'E2E_NO_LISTENER' });
  if (pids.some((pid) => pid !== owner)) {
    throw new Error('Port ' + port + ' is served by a process that is not the ' + label + ' (pid ' + owner + '); refusing to continue. Stop the other server or choose another port.');
  }
}

/**
 * Throws unless every listener on the E2E API port is the API process the E2E
 * stack started (`E2E_API_PID`). Call before any mutation.
 */
function assertOwnedApi(env = process.env, { listeners = listenerPids } = {}) {
  assertOwnedListener('E2E API', e2eApiPort(env), env.E2E_API_PID, listeners);
}

/**
 * Verifies every local server a scenario browser may use and returns their
 * origins. API and web are always required; Groshly only when the stack started
 * it (`E2E_GROSHLY_PID`), so a partial run never trusts whatever holds its port.
 */
function verifiedLoopbackOrigins(env = process.env, { listeners = listenerPids } = {}) {
  assertOwnedApi(env, { listeners });
  const webPort = Number(env.E2E_WEB_PORT ?? '3000');
  assertOwnedListener('E2E web', webPort, env.E2E_WEB_PID, listeners);
  const origins = new Set([e2eApiBase(env).replace(/\/api$/, ''), 'http://localhost:' + webPort]);
  if (env.E2E_GROSHLY_PID) {
    const port = Number(env.E2E_GROSHLY_PORT ?? '3001');
    assertOwnedListener('E2E Groshly', port, env.E2E_GROSHLY_PID, listeners);
    origins.add('http://localhost:' + port);
  }
  return origins;
}

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else if (/\.(js|html|json)$/.test(name)) yield path;
  }
}

/** Loopback API URLs (`/api` suffix) a client bundle may embed, any host spelling. */
const LOOPBACK_API = /https?:\/\/(?:localhost|127(?:\.\d{1,3}){3}|\[::1\]|0\.0\.0\.0)(?::\d+)?\/api\b/g;

/**
 * The web bundle bakes `NEXT_PUBLIC_API_URL` at build time. Confirms the client
 * is configured for exactly `http://localhost:<port>/api`: that URL must be
 * present and no other loopback API URL (another port, `127.0.0.1`, `[::1]`)
 * may be. A missing build or an unconfirmed configuration (for example a build
 * with no API URL, which makes the browser use same-origin `/api`) throws.
 */
function assertWebBuiltForApi(webDir, port) {
  const expected = 'http://localhost:' + port + '/api';
  const staticDir = join(webDir, '.next', 'static');
  if (!existsSync(staticDir)) throw new Error('apps/web is not built; build it with NEXT_PUBLIC_API_URL=' + expected + ' first.');
  const found = new Set();
  for (const file of files(staticDir)) {
    for (const match of readFileSync(file, 'utf8').matchAll(LOOPBACK_API)) found.add(match[0]);
  }
  const others = [...found].filter((url) => url !== expected);
  if (others.length) throw new Error('apps/web embeds API URL(s) ' + others.join(', ') + ', not ' + expected + '; rebuild it with NEXT_PUBLIC_API_URL=' + expected + '.');
  if (!found.has(expected)) throw new Error('Cannot confirm that apps/web was built for ' + expected + '; rebuild it with NEXT_PUBLIC_API_URL=' + expected + '.');
}

/**
 * `verifiedLoopbackOrigins` with a bounded wait for listeners that are not yet
 * visible (readiness race). A foreign or unknown listener, a missing pid or any
 * other failure is final immediately; only "nothing listens" is retried.
 */
async function waitForVerifiedOrigins(env = process.env, { listeners = listenerPids, timeoutMs = 5000, intervalMs = 100 } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try { return verifiedLoopbackOrigins(env, { listeners }); } catch (error) {
      if (error.code !== 'E2E_NO_LISTENER' || Date.now() >= deadline) throw error;
      await new Promise((done) => setTimeout(done, intervalMs));
    }
  }
}

const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]', '0.0.0.0'];
const isApiPath = (pathname) => /^\/api(\/|$)/.test(pathname);

/**
 * Routes every request of a scenario browser context. Allowed: data/blob URLs
 * and verified E2E origins; `/api` paths only on the verified API origin. Any
 * other loopback request (a foreign server, another API spelling or port, or
 * same-origin `/api` on the web/Groshly host) is aborted and recorded in
 * `blocked`, so a wrong API never receives it whatever the bundle contains.
 * Scenario `page.route` handlers (e.g. the Groshly finance proxy, which
 * forwards to the verified API) run before this context route.
 */
async function guardBrowserContext(context, { origins, apiOrigin, blocked }) {
  await context.route('**/*', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (['data:', 'blob:'].includes(url.protocol)) return route.continue();
    if (!LOOPBACK_HOSTS.includes(url.hostname)) return route.abort();
    if (origins.has(url.origin) && (!isApiPath(url.pathname) || url.origin === apiOrigin)) return route.continue();
    blocked.push(request.method() + ' ' + url.origin + url.pathname);
    return route.abort();
  });
}

module.exports = { DEFAULT_E2E_API_PORT, e2eApiPort, e2eApiBase, listenerPids, lsofListenerPids, assertOwnedApi, verifiedLoopbackOrigins, waitForVerifiedOrigins, procListenerPids, UNKNOWN_OWNER, guardBrowserContext, assertWebBuiltForApi };
