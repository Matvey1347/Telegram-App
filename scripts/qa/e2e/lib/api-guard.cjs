/**
 * Fail-closed isolation for the E2E API. Scenarios register synthetic
 * workspaces over HTTP, so the API on the E2E port must be the process
 * `stack.mjs` started against the disposable `e2e_*` database, never another
 * localhost server that happens to hold the port. Nothing here sends an HTTP
 * request; ownership is read from the OS listener table.
 */
const { execFileSync } = require('node:child_process');
const { existsSync, readdirSync, readFileSync, statSync } = require('node:fs');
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

/** PIDs of every process listening on `port` (IPv4 and IPv6). */
function listenerPids(port) {
  try {
    const out = execFileSync('lsof', ['-nP', '-iTCP:' + port, '-sTCP:LISTEN', '-t'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return out.split('\n').filter(Boolean).map(Number);
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('lsof is required to prove who owns the E2E API port; cannot continue safely.');
    return []; // lsof exits 1 when nothing listens.
  }
}

/**
 * Throws unless every listener on the E2E API port is the API process the E2E
 * stack started (`E2E_API_PID`). Call before any mutation.
 */
function assertOwnedApi(env = process.env, { listeners = listenerPids } = {}) {
  const port = e2eApiPort(env);
  if (!/^[1-9]\d*$/.test(env.E2E_API_PID ?? '')) {
    throw new Error('E2E_API_PID is not set; run the scenarios through `pnpm test:e2e` so the API is started and owned by the E2E stack.');
  }
  const owner = Number(env.E2E_API_PID);
  const pids = listeners(port);
  if (!pids.length) throw new Error('Nothing listens on E2E API port ' + port + '; refusing to send registrations.');
  if (pids.some((pid) => pid !== owner)) {
    throw new Error('Port ' + port + ' is served by a process that is not the E2E API (pid ' + owner + '); refusing to send registrations. Stop the other server or set E2E_API_PORT.');
  }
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
 * Browser traffic guard: origins a scenario page may reach on loopback. Any
 * other loopback origin (a different API port, `127.0.0.1` spelling) is a
 * foreign server and must be aborted, never forwarded.
 */
function allowedLoopbackOrigins(env = process.env) {
  return new Set([
    e2eApiBase(env).replace(/\/api$/, ''),
    'http://localhost:' + (env.E2E_WEB_PORT ?? '3000'),
    'http://localhost:' + (env.E2E_GROSHLY_PORT ?? '3001'),
  ]);
}

module.exports = { DEFAULT_E2E_API_PORT, e2eApiPort, e2eApiBase, listenerPids, assertOwnedApi, assertWebBuiltForApi, allowedLoopbackOrigins };
