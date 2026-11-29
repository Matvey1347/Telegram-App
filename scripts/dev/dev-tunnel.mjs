import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { localDatabaseEnvironment } from "./dev-database-environment.mjs";
import {
  createServer as createHttpServer,
  request as httpRequest,
} from "node:http";
import { connect as connectToUpstream, createServer } from "node:net";
import { randomBytes } from "node:crypto";
import { assertPortAvailable } from "./dev-port-availability.mjs";
import { useLocalDatabase } from "./dev-local-database.mjs";
import { terminateDevChildren } from "./dev-process-termination.mjs";
import { registerDevLauncher } from "./dev-launcher-ownership.mjs";
import { waitForHttpReady } from "./dev-service-readiness.mjs";
import { localBotPublicEnvironment } from "../deployment/public-origin-environment.mjs";
import { extractCloudflareQuickTunnelUrl } from "./dev-cloudflare-tunnel.mjs";
import {
  createDevTerminalDashboard,
  createOutputCapture,
} from "./dev-terminal-dashboard.mjs";
import {
  assertFinanceLocalBotProfile,
  LOCAL_PRODUCTS,
  financeApiEnvironment,
  financeLocalBotRuntimeEnvironment,
  financeWebEnvironment,
} from "./dev-products.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));

const withCloudflare = process.argv.includes("--cloudflare");
const withFinanceApi = process.argv.includes("--finance");
const withWorkspaceBots = process.argv.includes("--bots");
const withSystemBot =
  withWorkspaceBots || process.argv.includes("--system-bot");
const withBotRuntime = withWorkspaceBots || withSystemBot;
const usesLocalBotGateway = withBotRuntime || withFinanceApi;
const localApiPort = withFinanceApi ? 4001 : 4000;
const tunnelTargetPort = Number(process.env.TUNNEL_TARGET_PORT || 3000);
const botGatewayPort = 4100;
const localBotActivationTimeoutMs = 5 * 60_000;
const children = new Set();
let stopping = false;
let backendReady = false;
let financeLocalBotId;
const localDevControlSecret = randomBytes(32).toString("base64url");
const dashboard = createDevTerminalDashboard({
  title: withFinanceApi ? "Finance tunnel" : "Nexeloq tunnel",
  columns: [
    { id: withFinanceApi ? "finance" : "nexeloq", label: withFinanceApi ? "Finance" : "Nexeloq" },
  ],
});
const dashboardColumn = withFinanceApi ? "finance" : "nexeloq";
const dashboardServices = withFinanceApi
  ? [
      ["Finance API", "API · :4001"],
      ["Database", "Database"],
      ["Finance Web", "Web · :3001"],
      ["Mini App gateway", "Gateway · :4100"],
      ["Cloudflare", "Cloudflare tunnel"],
      ["Finance bot", "LOCAL bot"],
      ["Bot cleanup", "Cleanup on exit"],
    ]
  : [
      ["Backend", "API · :4000"],
      ["Frontend", "Web · :3000"],
      ["Mini App gateway", "Gateway · :4100"],
      ["Cloudflare", "Cloudflare tunnel"],
      ["Bot activation", "LOCAL bots"],
      ["Bot cleanup", "Cleanup on exit"],
      ["Database", "Database"],
      ["Prisma", "Prisma client"],
    ];
const dashboardIds = new Map();
for (const [name, label] of dashboardServices) {
  const id = name.toLowerCase().replaceAll(/[^a-z0-9]+/gu, "-");
  dashboardIds.set(name, id);
  dashboard.register(id, { column: dashboardColumn, label });
}
dashboardIds.set("Cloudflare Tunnel", dashboardIds.get("Cloudflare"));
if (withFinanceApi) {
  dashboardIds.set("Bot activation", dashboardIds.get("Finance bot"));
}
dashboard.render();

if (withFinanceApi && withBotRuntime) {
  throw new Error("--finance cannot be combined with --bots or --system-bot");
}

function status(name, message) {
  const id = dashboardIds.get(name);
  if (id) dashboard.update(id, "ready", message);
  else dashboard.notice(`✓ ${name}: ${message}`);
}

function failure(name, error) {
  const id = dashboardIds.get(name);
  if (id) dashboard.fail(id, error);
  else dashboard.notice(`✗ ${name}: ${error instanceof Error ? error.message : error}`);
}

async function stop(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  if ((withWorkspaceBots && backendReady) || financeLocalBotId) {
    try {
      const response = await fetch(
        `http://127.0.0.1:${localApiPort}/api/telegram/bots/runtime/local-development/stop${financeBotScope()}`,
        {
          method: "POST",
          headers: { "x-local-dev-control-secret": localDevControlSecret },
          signal: AbortSignal.timeout(15_000),
        },
      );
      if (!response.ok)
        throw new Error(`cleanup returned HTTP ${response.status}`);
      status("Bot cleanup", "LOCAL links, keyboards and webhooks removed");
    } catch (error) {
      failure("Bot cleanup", error);
    }
  }
  await terminateDevChildren(children);
  dashboard.dispose();
  process.exit(exitCode);
}

for (const signal of [
  "SIGINT",
  "SIGTERM",
  ...(process.platform === "win32" ? [] : ["SIGHUP"]),
]) {
  process.on(signal, () => void stop());
}

function relayErrors(name, stream, recentLines, onLine) {
  const id = dashboardIds.get(name);
  const capture = createOutputCapture({
    onDiagnostic: (message) => {
      if (!stopping && id) dashboard.update(id, "failed", message);
    },
    onLine: (line) => {
      onLine?.(line);
      if (line.trim()) {
        recentLines.push(line);
        if (recentLines.length > 20) recentLines.shift();
      }
    },
  });
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => capture.write(chunk));
  return capture;
}

function start(name, command, args, env, required = true, onLine) {
  const recentLines = [];
  const child = spawn(command, args, {
    cwd: process.cwd(),
    env: { ...process.env, ...env, TELEGRAM_DEV_MANAGED_LAUNCH: "1" },
    stdio: ["ignore", "pipe", "pipe"],
    detached: process.platform !== "win32",
  });
  const id = dashboardIds.get(name);
  if (id) dashboard.update(id, "starting", "Starting");
  children.add(child);
  relayErrors(name, child.stdout, recentLines, onLine);
  relayErrors(name, child.stderr, recentLines, onLine);
  child.once("error", (error) => {
    failure(name, error);
    if (typeof required === "function" ? required() : required) void stop(1);
  });
  child.once("exit", (code) => {
    children.delete(child);
    const isRequired = typeof required === "function" ? required() : required;
    if (!stopping && isRequired) {
      failure(name, `stopped (code ${code ?? "unknown"})`);
      if (recentLines.length) {
        dashboard.notice(`${name} recent output:\n${recentLines.join("\n")}`);
      }
      void stop(code ?? 1);
    }
    if (!stopping && !isRequired) {
      failure(name, `stopped (code ${code ?? "unknown"})`);
    }
  });
  return child;
}

function runOnce(name, command, args, env = {}) {
  return new Promise((resolve, reject) => {
    const recentLines = [];
    const id = dashboardIds.get(name);
    if (id) dashboard.update(id, "starting", "Starting");
    const child = spawn(command, args, {
      cwd: process.cwd(),
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
    });
    children.add(child);
    relayErrors(name, child.stdout, recentLines);
    relayErrors(name, child.stderr, recentLines);
    child.once("error", reject);
    child.once("exit", (code) => {
      children.delete(child);
      if (code === 0) {
        resolve();
        return;
      }
      reject(
        new Error(
          `stopped (code ${code ?? "unknown"})${recentLines.length ? `\n${recentLines.join("\n")}` : ""}`,
        ),
      );
    });
  });
}

async function runOnceWithRetries(name, command, args, env = {}, attempts = 3) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      if (stopping) return;
      await runOnce(name, command, args, env);
      return;
    } catch (error) {
      lastError = error;
      if (stopping || attempt === attempts) break;
      dashboard.notice(`○ ${name}: attempt ${attempt}/${attempts} failed; retrying…`);
      await new Promise((resolve) => setTimeout(resolve, attempt * 1_000));
    }
  }
  throw lastError;
}

async function prepareLocalSchema() {
  await runOnceWithRetries("Database", "pnpm", [
    "--filter", "api", "run", "db:deploy:safe",
  ]);
  status("Database", "pending migrations applied; schema verified");
}

function financeBotScope() {
  return financeLocalBotId ? `?botIntegrationId=${encodeURIComponent(financeLocalBotId)}` : "";
}

async function activateLocalBots() {
  const response = await fetch(
    `http://127.0.0.1:${localApiPort}/api/telegram/bots/runtime/local-development/start${financeBotScope()}`,
    {
      method: "POST",
      headers: { "x-local-dev-control-secret": localDevControlSecret },
      signal: AbortSignal.timeout(localBotActivationTimeoutMs),
    },
  );
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    const message = detail
      .replace(/\s+/g, " ")
      .replace(/[\r\n]/g, " ")
      .slice(0, 240);
    const error = new Error(
      `LOCAL bot activation returned HTTP ${response.status}${message ? `: ${message}` : ""}`,
    );
    failure("Bot activation", error);
    throw error;
  }
  const result = await response.json().catch(() => null);
  const runtimes = Array.isArray(result?.runtimes) ? result.runtimes : [];
  const inactive = runtimes.filter(
    (runtime) =>
      runtime.runtimeStatus !== "ACTIVE" ||
      runtime.webhookStatus !== "CONFIGURED",
  );
  if (result?.started !== true || runtimes.length === 0 || inactive.length) {
    const error = new Error(
      "LOCAL bot activation endpoint did not confirm an ACTIVE runtime with a configured webhook",
    );
    failure("Bot activation", error);
    throw error;
  }
  status(
    "Bot activation",
    `${runtimes.length} LOCAL runtime${runtimes.length === 1 ? "" : "s"} active; webhook configured`,
  );
  return runtimes;
}

async function synchronizeFinanceLocalBot() {
  const response = await fetch(
    `http://127.0.0.1:${localApiPort}/api/finance/local-development/synchronize-bot`,
    {
      method: "POST",
      headers: { "x-local-dev-control-secret": localDevControlSecret },
      signal: AbortSignal.timeout(localBotActivationTimeoutMs),
    },
  );
  if (!response.ok) {
    const detail = (await response.text().catch(() => ""))
      .replace(/\s+/g, " ")
      .slice(0, 240);
    const error = new Error(
      `Finance LOCAL bot synchronization returned HTTP ${response.status}${detail ? `: ${detail}` : ""}`,
    );
    failure("Finance bot", error);
    throw error;
  }
  const result = await response.json().catch(() => null);
  if (result?.synchronized !== true || !result.botIntegrationId) {
    const error = new Error("Finance LOCAL bot synchronization was not confirmed");
    failure("Finance bot", error);
    throw error;
  }
  financeLocalBotId = result.botIntegrationId;
  const username =
    typeof result.username === "string" && result.username.trim()
      ? `@${result.username.replace(/^@/u, "")}`
      : "LOCAL Finance bot";
  status(
    "Finance bot",
    `${username} token synchronized from products/finance/.env.local`,
  );
  return username;
}

async function assertCloudflaredAvailable() {
  await new Promise((resolve, reject) => {
    const child = spawn("cloudflared", ["--version"], {
      stdio: "ignore",
    });
    child.once("error", () =>
      reject(
        new Error(
          "cloudflared is not installed. On macOS run: brew install cloudflared",
        ),
      ),
    );
    child.once("exit", (code) =>
      code === 0
        ? resolve()
        : reject(new Error("cloudflared --version failed")),
    );
  });
}

async function startCloudflareTunnel() {
  await assertCloudflaredAvailable();
  const targetPort = usesLocalBotGateway ? botGatewayPort : tunnelTargetPort;
  let lastError;
  let url = null;
  for (let attempt = 1; attempt <= 3 && !url && !stopping; attempt += 1) {
    let ready = false;
    let child;
    try {
      url = await new Promise((resolve, reject) => {
        let settled = false;
        const finish = (callback, value) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          callback(value);
        };
        const timeout = setTimeout(() => {
          child?.kill("SIGTERM");
          finish(
            reject,
            new Error("cloudflared did not return a quick Tunnel URL in 45s"),
          );
        }, 45_000);
        timeout.unref();
        child = start(
          "Cloudflare",
          "cloudflared",
          [
            "tunnel",
            "--no-autoupdate",
            "--url",
            `http://127.0.0.1:${targetPort}`,
          ],
          { TUNNEL_TRANSPORT_PROTOCOL: "http2" },
          () => ready,
          (line) => {
            const publicUrl = extractCloudflareQuickTunnelUrl(line);
            if (!publicUrl) return;
            finish(resolve, publicUrl);
          },
        );
        child.once("error", (error) => finish(reject, error));
        child.once("exit", (code) =>
          finish(
            reject,
            new Error(
              `cloudflared stopped before creating a tunnel (code ${code ?? "unknown"})`,
            ),
          ),
        );
      });
      // Quick Tunnel URLs are printed before Cloudflare DNS has necessarily
      // propagated. Do not hand such a dead URL to Telegram: its webhook
      // would accept a prompt but never receive the forwarded post.
      if (!withFinanceApi) await assertTunnelReachable(url);
      ready = true;
    } catch (error) {
      url = null;
      child?.kill("SIGTERM");
      lastError = error;
      if (attempt < 3) {
        dashboard.notice(`○ Cloudflare Tunnel: attempt ${attempt}/3 failed; retrying…`);
        await new Promise((resolve) => setTimeout(resolve, attempt * 1_000));
      }
    }
  }
  if (!url) {
    throw new Error(
      `could not create a quick Tunnel after 3 attempts: ${lastError instanceof Error ? lastError.message : "unknown error"}`,
    );
  }
  if (withFinanceApi) {
    dashboard.update(dashboardIds.get("Cloudflare Tunnel"), "starting", "Waiting for public web and API");
  } else {
    status("Cloudflare Tunnel", url);
  }
  dashboard.notice(
    `Tunnel target: http://localhost:${targetPort}${usesLocalBotGateway ? " (API + web gateway)" : tunnelTargetPort === 4000 ? "/api" : ""}`,
  );
  dashboard.notice(
    withFinanceApi
      ? "  Telegram calls this HTTPS URL; Finance runs at localhost:4001 and localhost:3001."
      : withBotRuntime
        ? "  Telegram calls this HTTPS URL; the localhost browser continues to call http://localhost:4000/api directly."
        : "The local web app continues to call http://localhost:4000/api.",
  );
  return url;
}

async function assertTunnelReachable(url) {
  let lastError;
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });
      // The gateway can legitimately return 502 until API/web have started.
      // A Cloudflare 530 (or DNS failure) means the public tunnel is unusable.
      if (response.status !== 530 && response.status !== 503) return;
      lastError = new Error("Cloudflare returned HTTP 530");
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, attempt * 1_000));
  }
  throw new Error(
    `quick Tunnel URL is not publicly reachable: ${lastError instanceof Error ? lastError.message : "unknown error"}`,
  );
}

function startBotGateway(apiPort = 4000, webPort = 3000) {
  const gateway = createHttpServer((incoming, outgoing) => {
    const targetPort = incoming.url?.startsWith("/api") ? apiPort : webPort;
    const proxy = httpRequest(
      {
        host: "127.0.0.1",
        port: targetPort,
        method: incoming.method,
        path: incoming.url,
        // Connect to the local target without rewriting the browser-facing
        // Host header. Next uses that host while constructing its App Router
        // response; replacing it with 127.0.0.1 prevents the public/gateway
        // page from hydrating even though every chunk returns 200.
        headers: incoming.headers,
      },
      (response) => {
        outgoing.writeHead(response.statusCode || 502, response.headers);
        response.pipe(outgoing);
      },
    );
    proxy.on("error", () => {
      if (!outgoing.headersSent) outgoing.writeHead(502);
      outgoing.end("Local development service is not ready yet.");
    });
    incoming.pipe(proxy);
  });
  // Next's development client opens a WebSocket before it hydrates App Router
  // client components. A plain HTTP-only proxy leaves the Finance page as
  // inert server HTML forever: no effects, click handlers, or API requests.
  gateway.on("upgrade", (incoming, socket, head) => {
    const targetPort = incoming.url?.startsWith("/api") ? apiPort : webPort;
    const upstream = connectToUpstream(targetPort, "127.0.0.1");
    let connected = false;

    const closeWithBadGateway = () => {
      upstream.destroy();
      if (!socket.destroyed) {
        if (!connected) {
          socket.write("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n");
        }
        socket.destroy();
      }
    };

    upstream.once("connect", () => {
      connected = true;
      const rawHeaders = [];
      for (let index = 0; index < incoming.rawHeaders.length; index += 2) {
        rawHeaders.push(
          `${incoming.rawHeaders[index]}: ${incoming.rawHeaders[index + 1]}`,
        );
      }
      upstream.write(
        `${incoming.method} ${incoming.url} HTTP/${incoming.httpVersion}\r\n${rawHeaders.join("\r\n")}\r\n\r\n`,
      );
      if (head.length) upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });
    upstream.once("error", closeWithBadGateway);
    socket.once("error", () => upstream.destroy());
  });
  gateway.listen(botGatewayPort, "127.0.0.1");
  children.add({ kill: () => gateway.close() });
  status("Mini App gateway", `http://localhost:${botGatewayPort}`);
}

if (withFinanceApi) {
  if (!withCloudflare) {
    failure(
      "Finance tunnel",
      "requires --cloudflare for an HTTPS Telegram endpoint.",
    );
    process.exit(1);
  }
  try {
    await useLocalDatabase();
    assertFinanceLocalBotProfile();
    const financeEnvironment = financeApiEnvironment();
    await Promise.all([
      ...LOCAL_PRODUCTS.finance.ports.map(([port, name]) => assertPortAvailable(port, name)),
      assertPortAvailable(botGatewayPort, "Finance bot gateway"),
    ]);
    registerDevLauncher([3001, 4001, botGatewayPort]);
    await prepareLocalSchema();
    if (stopping) await new Promise(() => {});
    startBotGateway(4001, 3001);
    const publicUrl = await startCloudflareTunnel();
    start("Finance API", "pnpm", ["--filter", "api", "dev"], {
      ...LOCAL_PRODUCTS.finance.processes[0].env,
      LOCAL_DEV_BOTS_CONTROL_SECRET: localDevControlSecret,
      ...financeEnvironment,
      TELEGRAM_SUPPORT_WEBHOOK_OWNER: "off",
      ...financeLocalBotRuntimeEnvironment(),
      ...localBotPublicEnvironment(publicUrl),
      FINANCE_WEB_PUBLIC_URL: publicUrl,
    });
    start(
      "Finance Web",
      "pnpm",
      ["--filter", "@telegram-system/finance-web", "dev"],
      {
        ...financeWebEnvironment(),
        NEXT_PUBLIC_DATABASE_ENV: localDatabaseEnvironment(),
        FINANCE_API_PROXY: "true",
        FINANCE_API_PROXY_URL: "",
        FINANCE_ALLOWED_DEV_ORIGIN: publicUrl,
      },
    );
    await Promise.all([
      waitForHttpReady("http://127.0.0.1:4001/api/health").then(() =>
        status("Finance API", "http://localhost:4001/api"),
      ),
      waitForHttpReady("http://127.0.0.1:3001/health").then(() =>
        status("Finance Web", "http://localhost:3001"),
      ),
    ]);
    await Promise.all([
      waitForHttpReady(`${publicUrl}/api/health`),
      waitForHttpReady(`${publicUrl}/health`),
    ]);
    status("Cloudflare Tunnel", publicUrl);
    backendReady = true;
    const username = await synchronizeFinanceLocalBot();
    await activateLocalBots();
    dashboard.notice(
      `✓ Finance bot ${username}: LOCAL webhook confirmed. Open this bot in Telegram and send /start. Ctrl-C removes its local webhook and Mini App links.`,
    );
    await new Promise(() => {});
  } catch (error) {
    failure("Finance tunnel", error);
    await stop(1);
  }
} else {
  dashboard.notice("Starting local development…");
  try {
    await useLocalDatabase();
    await Promise.all([
      assertPortAvailable(4000, "Backend"),
      assertPortAvailable(3000, "Frontend"),
      ...(withBotRuntime
        ? [assertPortAvailable(botGatewayPort, "Bot gateway")]
        : []),
    ]);
    registerDevLauncher([3000, 4000, ...(usesLocalBotGateway ? [botGatewayPort] : [])]);
  } catch (error) {
    failure("Local development", error);
    process.exit(1);
  }

  try {
    await prepareLocalSchema();
    if (stopping) await new Promise(() => {});
  } catch (error) {
    failure("Database", error);
    await stop(1);
  }

  try {
    // Nest watches application sources, but it cannot regenerate Prisma's
    // generated TypeScript contract after schema.prisma changes. Generate once
    // before compilation and keep Prisma's own watcher beside Nest so schema
    // edits recover without restarting the whole local-bot stack.
    await runOnce("Prisma", "pnpm", [
      "--filter",
      "api",
      "exec",
      "prisma",
      "generate",
      "--no-hints",
    ]);
    start("Prisma", "pnpm", [
      "--filter",
      "api",
      "exec",
      "prisma",
      "generate",
      "--watch",
      "--no-hints",
    ]);
    status("Prisma", "client generated; schema watcher active");
  } catch (error) {
    failure("Prisma", error);
    await stop(1);
  }
  if (withBotRuntime) startBotGateway();
  let publicApiUrl = null;
  try {
    publicApiUrl = withCloudflare ? await startCloudflareTunnel() : null;
  } catch (error) {
    failure("Cloudflare Tunnel", error);
  }
  if (withBotRuntime && !publicApiUrl) {
    failure(
      "Bot development",
      "requires an HTTPS Cloudflare Tunnel so Telegram can deliver webhook updates.",
    );
    await stop(1);
  }
  start("Backend", "pnpm", ["--filter", "api", "dev"], {
    // The consumer Web App must return through the public gateway after a
    // Telegram Login Widget callback. Dashboard CORS still explicitly permits
    // localhost, so internal development remains available there.
    PORT: "4000",
    API_PORT: "4000",
    FRONTEND_URL:
      withBotRuntime && publicApiUrl ? publicApiUrl : "http://localhost:3000",
    TELEGRAM_SYSTEM_BOT_ENVIRONMENT: withSystemBot ? "LOCAL" : "",
    TELEGRAM_BOT_RUNTIME_ENVIRONMENT: withWorkspaceBots ? "LOCAL" : "",
    LOCAL_DEV_BOTS_CONTROL_SECRET: withWorkspaceBots
      ? localDevControlSecret
      : "",
    ...(withBotRuntime && publicApiUrl
      ? {
          ...localBotPublicEnvironment(publicApiUrl),
        }
      : {}),
  });
  start(
    "Frontend",
    "pnpm",
    ["--filter", "web", "exec", "next", "dev", "--port", "3000"],
    {
      // localhost:3000 talks directly to the configured local API. Any public
      // HTTPS page receiving this loopback URL resolves API calls to same-origin
      // /api, without a product-specific origin list or tunnel-vendor check.
      NEXT_PUBLIC_API_URL: "http://localhost:4000/api",
      NEXT_PUBLIC_DATABASE_ENV: localDatabaseEnvironment(),
      NEXT_ALLOWED_DEV_ORIGIN: publicApiUrl || "",
    },
  );

  try {
    const backendStartup = waitForHttpReady(
      "http://127.0.0.1:4000/api/health",
    ).then(() => {
      backendReady = true;
      return withWorkspaceBots ? activateLocalBots() : undefined;
    });
    await Promise.all([
      backendStartup,
      waitForHttpReady("http://127.0.0.1:3000"),
    ]);
    status("Backend", "http://localhost:4000/api");
    status("Frontend", "http://localhost:3000");
    if (withWorkspaceBots)
      dashboard.notice(
        "✓ Bot webhooks: LOCAL workspace runtimes and the LOCAL System Bot use this Cloudflare URL; PRODUCTION credentials are never selected. Changed Finance Mini App links are refreshed automatically.",
      );
    else if (withSystemBot)
      dashboard.notice(
        "✓ System Bot webhook: the LOCAL System Bot uses this Cloudflare URL; workspace bot runtimes and PRODUCTION credentials are not selected.",
      );
    if (!withCloudflare) dashboard.notice("○ Cloudflare Tunnel: disabled");
  } catch (error) {
    failure("Local development", error);
    await stop(1);
  }
}
