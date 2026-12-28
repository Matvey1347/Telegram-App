#!/usr/bin/env node
// Is production web behind main? Railway deploys both web apps from main by itself; this only
// checks the result. Lag = age of the oldest main commit that changes a service's watched
// files (its railway.json) and is not in the version its /health reports.
//   node tools/agents/web-lag.mjs            exit 0 fresh, 1 behind longer than the limit
//   node tools/agents/web-lag.mjs --alert    also tell the owner, at most once per 6 hours
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const LIMIT_MINUTES = 60;
const ALERT_EVERY_MS = 6 * 3_600_000;
export const SERVICES = [
  { name: "Nexeloq Web", health: "https://www.nexeloq.com/health", config: "apps/web/railway.json" },
  { name: "Groshly Web", health: "https://groshly.nexeloq.com/health", config: "apps/standalone/finance/web/railway.json" },
];
const root = fileURLToPath(new URL("../..", import.meta.url));
const git = (args) => execFileSync("git", args, { cwd: root, encoding: "utf8", timeout: 60_000, stdio: ["ignore", "pipe", "ignore"] }).trim();

// Three tries, so one network blip is not reported to the owner.
export async function withRetry(read, { tries = 3, pauseMs = 20_000 } = {}) {
  for (let left = tries; ; ) {
    try { return await read(); } catch (e) { if (--left < 1) throw e; }
    await new Promise((resolve) => setTimeout(resolve, pauseMs));
  }
}

async function readVersion(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  const { version } = await res.json();
  if (!/^[0-9a-f]{40}$/.test(version ?? "")) throw new Error("no version");
  return version;
}
const deployedVersion = (url) => withRetry(() => readVersion(url));

export async function check({ services = SERVICES, run = git, version = deployedVersion, now = Date.now(), limit = LIMIT_MINUTES } = {}) {
  // A failing fetch must be heard too: against a stale origin/main the web always looks fresh.
  try { await withRetry(async () => run(["fetch", "--quiet", "origin", "main"]), { pauseMs: 1000 }); } catch {
    return [{ name: "git", ok: false, text: "Отставание веба не проверяется: git fetch origin main не проходит" }];
  }
  return Promise.all(services.map(async ({ name, health, config }) => {
    try {
      const sha = await version(health);
      const { watchPatterns } = JSON.parse(run(["show", `origin/main:${config}`])).build;
      const times = run(["log", "--first-parent", "--format=%ct", `${sha}..origin/main`, "--", ...watchPatterns.map((p) => `:(top,glob)${p}`)]);
      const oldest = times ? Math.min(...times.split("\n").map(Number)) * 1000 : null;
      const minutes = oldest === null ? 0 : Math.floor((now - oldest) / 60_000);
      return { name, ok: minutes <= limit, text: minutes ? `${name}: прод ${sha.slice(0, 8)} отстаёт от main на ${minutes} мин` : `${name}: прод ${sha.slice(0, 8)} не отстаёт` };
    } catch {
      return { name, ok: false, text: `${name}: не удалось проверить версию прода` };
    }
  }));
}

export function alert(results, { stamp, now = Date.now(), send }) {
  const bad = results.filter((r) => !r.ok);
  if (!bad.length) return false;
  try { if (now - statSync(stamp).mtimeMs < ALERT_EVERY_MS) return false; } catch {}
  send(`${bad.map((r) => r.text).join("\n")}\nПроверьте деплой сервиса в Railway (проект Nexeloq Frontends).`);
  writeFileSync(stamp, "");
  return true;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  const results = await check();
  for (const r of results) console.log(r.text);
  if (process.argv.includes("--alert")) {
    const dir = join(homedir(), ".config", "nexeloq-agents");
    alert(results, { stamp: join(dir, "web-lag-alert"), send: (text) => execFileSync(process.execPath, [join(dir, "owner-bot.mjs"), "send"], { input: text, timeout: 90_000 }) });
  }
  process.exitCode = results.every((r) => r.ok) ? 0 : 1;
}
