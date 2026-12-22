#!/usr/bin/env node
/**
 * Starts the built API (E2E_API_PORT, default :4000) and web (:3000) against a
 * disposable localhost `e2e_*` database, runs the owner-flow scenarios, then
 * stops both hosts.
 * Prerequisites: `pnpm --filter api build`, web built with
 * NEXT_PUBLIC_API_URL=http://localhost:<E2E_API_PORT>/api, schema deployed to
 * E2E_DATABASE_URL.
 * No real Telegram token/session is configured; see docs/qa/E2E_OWNER_FLOWS.md.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';

const { e2eApiPort, waitForVerifiedOrigins, assertWebBuiltForApi } = createRequire(import.meta.url)('./lib/api-guard.cjs');

const root = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const databaseUrl = process.env.E2E_DATABASE_URL;
if (!databaseUrl) throw new Error('E2E_DATABASE_URL is required (disposable localhost e2e_* database).');
const { hostname, pathname } = new URL(databaseUrl);
if (!['localhost', '127.0.0.1', '[::1]'].includes(hostname) || !/^\/e2e_[a-z0-9_]+$/.test(pathname)) {
  throw new Error('E2E_DATABASE_URL must target a localhost e2e_* database.');
}

const apiPort = e2eApiPort();
const webPort = process.env.E2E_WEB_PORT ?? '3000';
const groshlyPort = process.env.E2E_GROSHLY_PORT ?? '3001';
const scenarios = process.argv.slice(2);
const needsGroshly = !scenarios.length || scenarios.some((name) => readdirSync(join(root, 'scripts/qa/e2e/scenarios')).some((file) => file.startsWith('groshly-') && file.includes(name)));
const children = [];
const stop = () => children.forEach((child) => child.kill('SIGTERM'));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { stop(); process.exit(130); });

// A foreign server on our ports would receive the scenarios' registrations.
function assertFree(port) {
  return new Promise((done, fail) => {
    const probe = createServer();
    probe.once('error', () => fail(new Error(`Port ${port} is in use; stop the other server first.`)));
    probe.listen(port, () => probe.close(() => done()));
  });
}

function start(name, command, args, options) {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options });
  let tail = '';
  child.exited = false;
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { tail = (tail + chunk).slice(-4000); });
  child.on('exit', (code) => { child.exited = true; if (code) console.error(`[${name}] exited ${code}\n${tail}`); });
  children.push(child);
  return child;
}

async function waitFor(url, label) {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (children.some((child) => child.exited)) throw new Error(`${label} host exited before becoming ready`);
    try { if ((await fetch(url)).status < 500) return; } catch { /* not up yet */ }
    await new Promise((done) => setTimeout(done, 1000));
  }
  throw new Error(`${label} did not become ready`);
}

let code = 1;
try {
  await assertFree(apiPort);
  await assertFree(Number(webPort));
  if (needsGroshly) await assertFree(Number(groshlyPort));
  // Isolated cwd so no repository env file can leak other credentials in.
  assertWebBuiltForApi(join(root, 'apps/web'), apiPort);
  const cwd = mkdtempSync(join(tmpdir(), 'e2e-api-'));
  const api = start('api', process.execPath, [join(root, 'apps/api/dist/main.js')], {
    cwd,
    env: {
      PATH: process.env.PATH, NODE_ENV: 'test', PORT: String(apiPort),
      DATABASE_URL: databaseUrl, FRONTEND_URL: 'http://localhost:' + webPort,
      JWT_SECRET: randomBytes(24).toString('hex'),
      BOT_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    },
  });
  const web = start('web', process.execPath, [join(root, 'apps/web/node_modules/next/dist/bin/next'), 'start', '-p', webPort], {
    cwd: join(root, 'apps/web'),
    env: { PATH: process.env.PATH, NEXT_PUBLIC_API_URL: 'http://localhost:' + apiPort + '/api', NEXT_TELEMETRY_DISABLED: '1' },
  });
  await waitFor('http://localhost:' + apiPort + '/api/health', 'API');
  await waitFor('http://localhost:' + webPort, 'web');
  // Pids of the servers this stack started; Groshly only when it runs (partial runs).
  const ownedEnv = { E2E_API_PORT: String(apiPort), E2E_API_PID: String(api.pid), E2E_WEB_PORT: webPort, E2E_WEB_PID: String(web.pid), E2E_GROSHLY_PORT: groshlyPort };
  if (needsGroshly) {
    const groshlyWeb = join(root, 'apps/standalone/finance/web');
    const groshly = start('groshly', process.execPath, [join(groshlyWeb, 'node_modules/next/dist/bin/next'), 'start', '-p', groshlyPort], {
      cwd: groshlyWeb,
      env: { PATH: process.env.PATH, NEXT_TELEMETRY_DISABLED: '1' },
    });
    await waitFor('http://localhost:' + groshlyPort + '/health', 'Groshly');
    ownedEnv.E2E_GROSHLY_PID = String(groshly.pid);
  }
  // Ready answers must come from our own processes, not foreign servers on these ports.
  await waitForVerifiedOrigins(ownedEnv);
  const run = spawn(process.execPath, [process.env.E2E_RUNNER ?? join(root, 'scripts/qa/e2e/run.cjs'), ...process.argv.slice(2)], { stdio: 'inherit', env: { PATH: process.env.PATH, HOME: process.env.HOME, E2E_DATABASE_URL: databaseUrl, ...ownedEnv, E2E_DEBUG: process.env.E2E_DEBUG, QA_CHROMIUM_EXECUTABLE: process.env.QA_CHROMIUM_EXECUTABLE } });
  code = await new Promise((done) => run.on('exit', (value) => done(value ?? 1)));
} catch (error) {
  console.error(String(error.message));
} finally {
  stop();
}
process.exit(code);
