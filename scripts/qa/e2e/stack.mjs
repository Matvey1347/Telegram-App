#!/usr/bin/env node
/**
 * Starts the built API (:4000) and web (:3000) against a disposable localhost
 * `e2e_*` database, runs the owner-flow scenarios, then stops both hosts.
 * Prerequisites: `pnpm --filter api build`, web built with
 * NEXT_PUBLIC_API_URL=http://localhost:4000/api, schema deployed to E2E_DATABASE_URL.
 * No real Telegram token/session is configured; see docs/qa/E2E_OWNER_FLOWS.md.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(new URL('../../..', import.meta.url).pathname);
const databaseUrl = process.env.E2E_DATABASE_URL;
if (!databaseUrl) throw new Error('E2E_DATABASE_URL is required (disposable localhost e2e_* database).');
const { hostname, pathname } = new URL(databaseUrl);
if (!['localhost', '127.0.0.1', '[::1]'].includes(hostname) || !/^\/e2e_[a-z0-9_]+$/.test(pathname)) {
  throw new Error('E2E_DATABASE_URL must target a localhost e2e_* database.');
}

const children = [];
const stop = () => children.forEach((child) => child.kill('SIGTERM'));
process.on('SIGINT', () => { stop(); process.exit(130); });

function start(name, command, args, options) {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options });
  let tail = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { tail = (tail + chunk).slice(-4000); });
  child.on('exit', (code) => { if (code) console.error(`[${name}] exited ${code}\n${tail}`); });
  children.push(child);
  return child;
}

async function waitFor(url, label) {
  for (let attempt = 0; attempt < 120; attempt++) {
    try { if ((await fetch(url)).status < 500) return; } catch { /* not up yet */ }
    await new Promise((done) => setTimeout(done, 1000));
  }
  throw new Error(`${label} did not become ready`);
}

let code = 1;
try {
  // Isolated cwd so no repository env file can leak other credentials in.
  const cwd = mkdtempSync(join(tmpdir(), 'e2e-api-'));
  start('api', process.execPath, [join(root, 'apps/api/dist/main.js')], {
    cwd,
    env: {
      PATH: process.env.PATH, NODE_ENV: 'test', PORT: '4000',
      DATABASE_URL: databaseUrl, FRONTEND_URL: 'http://localhost:3000',
      JWT_SECRET: randomBytes(24).toString('hex'),
      BOT_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    },
  });
  start('web', process.execPath, [join(root, 'apps/web/node_modules/next/dist/bin/next'), 'start', '-p', '3000'], {
    cwd: join(root, 'apps/web'),
    env: { PATH: process.env.PATH, NEXT_PUBLIC_API_URL: 'http://localhost:4000/api' },
  });
  await waitFor('http://localhost:4000/api', 'API');
  await waitFor('http://localhost:3000', 'web');
  const run = spawn(process.execPath, [process.env.E2E_RUNNER ?? join(root, 'scripts/qa/e2e/run.cjs'), ...process.argv.slice(2)], { stdio: 'inherit', env: process.env });
  code = await new Promise((done) => run.on('exit', (value) => done(value ?? 1)));
} catch (error) {
  console.error(String(error.message));
} finally {
  stop();
}
process.exit(code);
