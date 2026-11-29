import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const retiredRuntimeKeys = [
  "FINANCE_MINI_APP_URL",
  "NEXT_PUBLIC_FINANCE_CONSUMER_GATEWAY_ORIGINS",
  "PUBLIC_API_URL",
  "TELEGRAM_BOT_WEBHOOK_BASE_URL",
  "TELEGRAM_SYSTEM_BOT_WEBHOOK_BASE_URL",
  "TELEGRAM_UPDATES_MODE",
  "TELEGRAM_SYNC_ENABLED",
  "TELEGRAM_SYNC_INTERVAL_MINUTES",
  "TELEGRAM_DAILY_ANALYTICS_SYNC_ENABLED",
  "TELEGRAM_MTTPROTO_SYNC_ENABLED",
  "TELEGRAM_ACCOUNT_CAPABILITY_TTL_HOURS",
  "TELEGRAM_ACCOUNT_CAPABILITY_REFRESH_CONCURRENCY",
  "TELEGRAM_ACCOUNT_CAPABILITY_CHECK_TIMEOUT_MS",
  "APP_LOG_RETENTION_DAYS",
  "APP_LOG_BATCH_SIZE",
  "APP_LOG_FLUSH_INTERVAL_MS",
  "APP_LOG_HTTP_SLOW_REQUEST_MS",
  "MEMORY_MONITOR_INTERVAL_MS",
  "MEMORY_MONITOR_RECOVERY_RSS_MB",
  "MEMORY_MONITOR_REMINDER_INTERVAL_MS",
  "TELEGRAM_OPERATIONAL_HISTORY_RETENTION_DAYS",
  "SCHEDULED_TASK_RUN_RETENTION_DAYS",
  "LOCAL_API_PROXY",
];

const roots = [
  "apps/api/src",
  "apps/web/src",
  "docs",
  "README.md",
  ...(existsSync(".env") ? [".env"] : []),
  ".env.example",
  "scripts/deployment/start-railway.mjs",
  "scripts/dev/dev-tunnel.mjs",
  "scripts/dev/dev-process-termination.mjs",
  "scripts/deployment/public-origin-environment.mjs",
];

function filesAt(target) {
  if (!statSync(target).isDirectory()) return [target];
  return readdirSync(target, { withFileTypes: true }).flatMap((entry) => {
    const child = path.join(target, entry.name);
    return entry.isDirectory() ? filesAt(child) : [child];
  });
}

test("retired environment keys cannot return to runtime, profile, or docs", () => {
  const failures = [];
  for (const file of roots.flatMap(filesAt)) {
    const source = readFileSync(file, "utf8");
    for (const key of retiredRuntimeKeys) {
      const exactKey = new RegExp(`(?<![A-Z0-9_])${key}(?![A-Z0-9_])`, "u");
      if (exactKey.test(source)) failures.push(`${file}: ${key}`);
    }
  }
  assert.deepEqual(failures, []);
});

test("script-only flags stay out of the permanent environment profile", () => {
  const profile = readFileSync(".env.example", "utf8");
  for (const key of ["PRISMA_BASELINE_RECONCILE", "RAILWAY_API_PROXY"]) {
    assert.equal(profile.includes(`${key}=`), false, key);
  }
});

test("standalone Finance API watches its shared billing catalog", () => {
  const asset = "products/finance/assets/finance-billing-offers.json";
  const config = JSON.parse(
    readFileSync("apps/standalone/finance/api/railway.json", "utf8"),
  );
  assert.ok(existsSync(asset));
  assert.ok(config.build.watchPatterns.includes(asset));
});

test("local System Bot requires opt-in and validated tunnel credentials", async () => {
  const scripts = JSON.parse(readFileSync("package.json", "utf8")).scripts;
  const localProducts = readFileSync("scripts/dev/dev-products.mjs", "utf8");
  assert.equal(scripts.dev, "pnpm dev:nexeloq");
  assert.match(localProducts, /TELEGRAM_SYSTEM_BOT_ENVIRONMENT:\s*""/u);
  assert.match(scripts["dev:all:tunnel"], /--system-bot(?:\s|$)/u);
  const { localSystemBotEnvironment } = await import("../dev/dev-products.mjs");
  assert.equal(localSystemBotEnvironment({ optedIn: true, tunnel: true, tokenVerified: true }).TELEGRAM_SYSTEM_BOT_ENVIRONMENT, "LOCAL");
  assert.equal(localSystemBotEnvironment({ optedIn: true, tunnel: true, tokenVerified: false }).TELEGRAM_SYSTEM_BOT_ENVIRONMENT, "");
  assert.equal(localSystemBotEnvironment({ optedIn: false, tunnel: true, tokenVerified: true }).TELEGRAM_SYSTEM_BOT_ENVIRONMENT, "");
  assert.match(scripts["dev:system-bot"], /--system-bot(?:\s|$)/u);

  const runner = readFileSync("scripts/dev/dev-tunnel.mjs", "utf8");
  assert.match(
    runner,
    /TELEGRAM_SYSTEM_BOT_ENVIRONMENT:\s*withSystemBot\s*\?\s*"LOCAL"\s*:\s*""/u,
  );
  assert.match(
    runner,
    /TELEGRAM_BOT_RUNTIME_ENVIRONMENT:\s*withWorkspaceBots\s*\?\s*"LOCAL"\s*:\s*""/u,
  );
});

test("Finance tunnel starts an isolated local Finance bot runtime", () => {
  const scripts = JSON.parse(readFileSync("package.json", "utf8")).scripts;
  const runner = readFileSync("scripts/dev/dev-tunnel.mjs", "utf8");
  assert.match(scripts["dev:finance:tunnel"], /--finance/u);
  assert.match(
    runner,
    /--finance cannot be combined with --bots or --system-bot/u,
  );
  assert.match(runner, /startBotGateway\(4001, 3001\)/u);
  assert.match(runner, /const financeEnvironment = financeApiEnvironment\(\)/u);
  assert.match(
    runner,
    /waitForHttpReady\("http:\/\/127\.0\.0\.1:4001\/api\/health"\)/u,
  );
  assert.match(runner, /waitForHttpReady\("http:\/\/127\.0\.0\.1:3001\/health"\)/u);
  assert.match(runner, /await activateLocalBots\(\)/u);
});

test("local bot development survives Prisma schema and tunnel transport changes", () => {
  const runner = readFileSync("scripts/dev/dev-tunnel.mjs", "utf8");
  const apiPackage = JSON.parse(readFileSync("apps/api/package.json", "utf8"));
  const developmentNestConfig = JSON.parse(
    readFileSync("apps/api/nest-cli.dev.json", "utf8"),
  );

  assert.match(runner, /"prisma",\s*"generate",\s*"--watch"/u);
  assert.match(runner, /"api",\s*"run",\s*"db:deploy:safe"/u);
  assert.match(runner, /runOnceWithRetries\("Database"/u);
  assert.ok(
    runner.indexOf('"db:deploy:safe"') < runner.indexOf('start("Backend"'),
    "database migrations must finish before the backend starts",
  );
  assert.match(runner, /TUNNEL_TRANSPORT_PROTOCOL:\s*"http2"/u);
  assert.match(runner, /await terminateDevChildren\(children\)/u);
  assert.match(runner, /localBotActivationTimeoutMs = 5 \* 60_000/u);
  assert.match(runner, /waitForHttpReady/u);
  assert.match(runner, /\["SIGHUP"\]/u);
  assert.equal(
    apiPackage.scripts.dev,
    "node ../../scripts/dev/dev-api-supervisor.mjs",
  );
  assert.equal(
    apiPackage.scripts["start:dev"],
    "node ../../scripts/dev/dev-api-supervisor.mjs",
  );
  const apiSupervisor = readFileSync("scripts/dev/dev-api-supervisor.mjs", "utf8");
  assert.match(apiSupervisor, /--config", "nest-cli\.dev\.json/u);
  assert.match(apiSupervisor, /waitForHealthyBackend/u);
  assert.equal(developmentNestConfig.compilerOptions.deleteOutDir, false);
  assert.equal(
    developmentNestConfig.entryFile,
    "main",
    "the development watcher must resolve the API entrypoint relative to apps/api/src",
  );
});
