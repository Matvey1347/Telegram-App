const { spawn } = require('node:child_process');
const { createRequire } = require('node:module');
const { existsSync } = require('node:fs');
const net = require('node:net');
const path = require('node:path');

const root = path.resolve(__dirname, '../../..');
const requireFromRoot = createRequire(path.join(root, 'package.json'));
const { chromium } = requireFromRoot('playwright-core');
const next = path.join(root, 'apps/web/node_modules/next/dist/bin/next');
const baseUrlFor = (port) => `http://127.0.0.1:${port}`;
const email = 'person@example.test';

function chromePath() {
  const candidates = [
    process.env.QA_CHROMIUM_EXECUTABLE,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ];
  const found = candidates.find((candidate) => candidate && existsSync(candidate));
  if (!found) throw new Error('No Chrome found; set QA_CHROMIUM_EXECUTABLE.');
  return found;
}

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function waitForWeb(url, server) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error('Next server exited before becoming ready.');
    try {
      const response = await fetch(url + '/new/login');
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('Next server did not become ready.');
}

async function runWorker(baseUrl, workerIndex, failedRuns) {
  const browser = await chromium.launch({ executablePath: chromePath(), headless: true, args: ['--disable-background-networking'] });
  const context = await browser.newContext();
  let seed = 0x99860000 + workerIndex * 997;
  let unauthorized = 0;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };

  await context.addInitScript((typedEmail) => {
    const state = (window.__loginHydration = { nodes: 0, removed: 0 });
    let current = null;
    const inspect = () => {
      const input = [...document.querySelectorAll('main input')].find((item) => item.getClientRects().length);
      if (input && input !== current) {
        current = input;
        state.nodes++;
        if (state.nodes === 1) {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, typedEmail);
          input.dispatchEvent(new Event('input', { bubbles: true }));
        }
      } else if (current && !current.isConnected) {
        current = null;
        state.removed++;
      }
    };
    new MutationObserver(inspect).observe(document, { childList: true, subtree: true });
    const loop = () => { inspect(); requestAnimationFrame(loop); };
    loop();
  }, email);

  await context.route((requestUrl) => requestUrl.origin !== new URL(baseUrl).origin || /\/auth\/|\/api\//.test(requestUrl.pathname), (route) => {
    if (/\/auth\//.test(route.request().url())) {
      unauthorized++;
      return route.fulfill({ status: 401, contentType: 'application/json', body: '{"message":"Unauthorized"}' });
    }
    return route.abort();
  });
  await context.route(/_next\/static\/.*\.js/, async (route) => {
    const delay = random() < 0.3 ? Math.floor(random() * 401) : 0;
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    await route.continue().catch(() => {});
  });

  const page = await context.newPage();
  // Старт тоже через выход: активная сессия, защищённый раздел, 401, переход на вход.
  await page.goto(baseUrl + '/health');
  await page.evaluate(() => localStorage.setItem('telegram_system_session_state', 'active'));
  await page.goto(baseUrl + '/new/finance?tab=overview');
  await page.waitForURL(/\/new\/login/, { waitUntil: 'load', timeout: 30000 });
  for (let iteration = 0; iteration < 50; iteration++) {
    // Выход: защищённая страница получает 401 на /auth/ и уходит на вход тем же путём, что logout (leaveForLogin).
    const before = unauthorized;
    // Сессия активна: страница защищённого раздела запрашивает /auth/, получает 401 и уходит на вход.
    await page.evaluate(() => {
      localStorage.setItem('telegram_system_session_state', 'active');
      window.location.href = '/new/finance?tab=overview';
    });
    // Сначала защищённая страница, потом НОВЫЙ документ входа: старый документ не может засчитаться.
    await page.waitForURL(/\/new\/finance/, { waitUntil: 'commit', timeout: 30000 });
    await page.waitForURL(/\/new\/login/, { waitUntil: 'commit', timeout: 30000 });
    await page.waitForLoadState('load');
    await page.waitForTimeout(900);
    const result = await page.evaluate(() => {
      const state = window.__loginHydration;
      const input = [...document.querySelectorAll('main input')].find((item) => item.getClientRects().length);
      const iconHref = document.head.querySelector('link[rel="icon"]')?.getAttribute('href') ?? '';
      return { nodes: state.nodes, removed: state.removed, value: input?.value ?? null, title: document.title, icon: decodeURIComponent(iconHref) };
    });
    if (unauthorized === before || result.nodes !== 1 || result.value !== email || !result.title.toLowerCase().includes('sign in') || !result.icon.includes('🔐')) {
      failedRuns.push({ worker: workerIndex, iteration, ...result });
    }
  }
  await context.close();
  await browser.close();
}

async function main() {
  const port = await freePort();
  const baseUrl = baseUrlFor(port);
  const server = spawn(process.execPath, [next, 'start', '-p', String(port)], {
    cwd: path.join(root, 'apps/web'),
    env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1' },
    stdio: 'ignore',
  });
  const failedRuns = [];
  try {
    await waitForWeb(baseUrl, server);
    await Promise.all(Array.from({ length: 2 }, (_, worker) => runWorker(baseUrl, worker, failedRuns)));
    const total = 100;
    console.log(JSON.stringify({ total, replacedOrLost: failedRuns.length, samples: failedRuns.slice(0, 5) }));
    if (failedRuns.length) process.exitCode = 1;
  } finally {
    if (server.exitCode === null) {
      server.kill('SIGTERM');
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          server.kill('SIGKILL');
          resolve();
        }, 5000);
        server.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
