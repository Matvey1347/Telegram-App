// Development only. Read quotas without starting a model turn or changing login.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";

export const CODEX_READ_SOURCE = "codex-app-server-read";
export const QUOTA_MAX_AGE_MS = 60 * 60 * 1000;
export const isProPlan = (plan) => plan === "pro" || plan === "prolite";

export function profileFingerprint(profile) {
  return createHash("sha256").update(JSON.stringify(profile)).digest("hex");
}

// LaunchAgents start with a bare PATH; without this every read under the
// dispatcher failed and the watchdog stopped runs for want of a reading (#215).
export function codexBinary(env = process.env, exists = existsSync) {
  if (env.NEXELOQ_CODEX_BIN) return env.NEXELOQ_CODEX_BIN;
  const dirs = [...(env.PATH ?? "").split(delimiter), join(env.HOME ?? "", ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin"];
  return dirs.filter(isAbsolute).map((dir) => join(dir, "codex")).find(exists) ?? "codex";
}

function quotaReadResult(result, accountId) {
  if (result?.accountId !== accountId) return { error: "account_unverified" };
  const limit = result.rateLimitsByLimitId?.codex ?? result.rateLimits;
  if (!limit || (limit.limitId != null && limit.limitId !== "codex")) return { error: "quota_unavailable" };
  const window = (w) => w && ({ usedPercent: w.usedPercent, windowDurationMins: w.windowDurationMins, resetsAt: w.resetsAt });
  return { limit: { planType: (limit.planType === "plus" || isProPlan(limit.planType)) ? limit.planType : undefined,
    primary: window(limit.primary), secondary: window(limit.secondary) },
    denied: result.ordinaryUsageAllowed === false || limit.spendControlReached === true };
}

export function readCodexQuota({ profile, binding, accountId }, { start = spawn, isDirectory = (path) => statSync(path, { throwIfNoEntry: false })?.isDirectory(), timeout = 8000 } = {}) {
  const observation = (result) => ({ quotaSource: CODEX_READ_SOURCE, observedAt: new Date().toISOString(), ...result });
  if (profile?.driver !== "codex" || profile.enabled !== true) return Promise.resolve(observation({ error: "profile_unavailable" }));
  if (!accountId || binding?.profileFingerprint !== profileFingerprint(profile) ||
      !/^[a-f0-9]{64}$/.test(binding?.emailSha256 ?? "") || !isAbsolute(binding?.codexHome ?? "")) return Promise.resolve(observation({ error: "binding_unverified" }));

  try {
    if (!isDirectory(binding.codexHome)) return Promise.resolve(observation({ error: "profile_unavailable" }));
  } catch {
    return Promise.resolve(observation({ error: "profile_unavailable" }));
  }

  return new Promise((resolve) => {
    const binary = codexBinary();
    const path = isAbsolute(binary) ? `${process.env.PATH}${delimiter}${dirname(binary)}` : process.env.PATH;
    const server = start(binary, ["app-server", "--listen", "stdio://"], {
      env: { HOME: process.env.HOME, PATH: path, TMPDIR: process.env.TMPDIR, CODEX_HOME: binding.codexHome },
      stdio: ["pipe", "pipe", "ignore"],
    });
    let finished = false;
    const lines = createInterface({ input: server.stdout });
    const timer = setTimeout(() => finish({ error: "timeout" }), timeout);
    function finish(result) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      lines.close();
      server.kill();
      resolve(observation(result));
    }
    const send = (method, id, params) => server.stdin.write(JSON.stringify({ method, id, params }) + "\n");
    server.on("error", () => finish({ error: "server_unavailable" }));
    server.on("close", () => finish({ error: "server_closed" }));
    server.stdin.on("error", () => finish({ error: "server_unavailable" }));
    lines.on("line", (line) => {
      let message;
      try { message = JSON.parse(line); } catch { return; }
      if (![1, 2, 3].includes(message?.id)) return;
      if (message.error) return finish({ error: "provider_error" });
      if (message.id === 3) return finish(quotaReadResult(message.result, accountId));
      if (message.id === 2) {
        const account = message.result?.account;
        if (account?.type !== "chatgpt" || typeof account.email !== "string" ||
            createHash("sha256").update(account.email.trim().toLowerCase()).digest("hex") !== binding.emailSha256)
          return finish({ error: "account_unverified" });
        send("account/rateLimits/read", 3);
        return;
      }
      send("initialized");
      send("account/read", 2, { refreshToken: false });
    });
    send("initialize", 1, { clientInfo: { name: "nexeloq-quota", version: "1.0.0" } });
  });
}
