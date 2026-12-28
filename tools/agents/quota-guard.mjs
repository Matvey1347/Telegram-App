#!/usr/bin/env node
// Development-only watchdog for the Codex reserves (#215). Every minute it reads the
// accounts' quotas live and interrupts agent runs of an account that nears its
// reserve. It does not cover threads a person created in the T3 UI, nor Codex used
// outside this T3. Rules: docs/agents/PROGRESS_AND_USAGE.md.
// Usage: quota-guard.mjs watch|once (dispatch.mjs --watch keeps `watch` running)
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isProtected, liveQuota, liveWeeklyQuota, ownerReserveFor, STOP_MARGIN, effectiveWeeklyReserve } from "./limits-policy.mjs";
import { keepNewerReadings, readConfig, readInstanceQuota, readUsageState, STATE_DIR } from "./usage-collect.mjs";

export const INTERVAL_MS = 60_000;
export const MAX_MISSES = 3; // unreadable for ~3 minutes: a protected account is stopped
const CAPABILITY_MS = 10 * 60_000;
const SLOT_MAX_MS = 10 * 60_000;
const HEARTBEAT = "quota-guard.json";

// A heartbeat counts only while the process that wrote it is still there.
export function readHeartbeat(dir = STATE_DIR) {
  try {
    const beat = JSON.parse(readFileSync(join(dir, HEARTBEAT), "utf8"));
    return Number.isInteger(beat.pid) && alive(beat.pid) ? beat : null;
  } catch {
    return null;
  }
}

function writeJson(file, value) {
  writeFileSync(`${file}.${process.pid}`, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${file}.${process.pid}`, file);
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
};

// Atomic one-per-account claim. The holder is the highest-numbered file; a dead or
// overdue holder is replaced by creating the next number, which only one can do.
export function claimAccountSlot(dir, accountId) {
  mkdirSync(dir, { recursive: true });
  const prefix = `quota-slot-${accountId}.`;
  const taken = readdirSync(dir).filter((f) => f.startsWith(prefix))
    .map((f) => Number(f.slice(prefix.length))).sort((a, b) => b - a);
  if (taken.length) {
    let holder = null;
    try { holder = JSON.parse(readFileSync(join(dir, prefix + taken[0]), "utf8")); } catch (error) {
      if (error.code !== "ENOENT") return null; // being written right now
    }
    if (holder && alive(holder.pid) && Date.now() - Date.parse(holder.at) < SLOT_MAX_MS) return null;
  }
  const file = join(dir, prefix + ((taken[0] ?? 0) + 1));
  try {
    writeFileSync(file, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }), { flag: "wx", mode: 0o600 });
  } catch {
    return null;
  }
  for (const n of taken) rmSync(join(dir, prefix + n), { force: true });
  return () => rmSync(file, { force: true });
}

// Unfinished runs of every project, straight from T3's own database (read-only).
export function activeRuns(t3Home = join(homedir(), ".t3")) {
  const out = execFileSync("sqlite3", ["-readonly", "-json", join(t3Home, "userdata", "statev2.sqlite"),
    `select r.run_id runId, r.thread_id threadId, r.status status, r.provider_instance_id instance,
       json_extract(t.payload_json, '$.createdBy') createdBy
     from orchestration_v2_projection_runs r join orchestration_v2_projection_threads t on t.thread_id = r.thread_id
     where r.status in ('queued','preparing','starting','running','waiting') and t.deleted_at is null`],
  { encoding: "utf8", timeout: 20_000, stdio: ["ignore", "pipe", "ignore"] });
  return out.trim() ? JSON.parse(out) : [];
}

// A short-lived local T3 session, revoked right after use. The token stays in memory.
export async function withT3(use, { t3Home = join(homedir(), ".t3"), t3 = process.env.T3CODE_CLI_PATH ?? join(t3Home, "bin", "t3") } = {}) {
  const { origin } = JSON.parse(readFileSync(join(t3Home, "userdata", "server-runtime.json"), "utf8"));
  const cli = (args) => execFileSync(t3, args, { encoding: "utf8", timeout: 30_000, stdio: ["ignore", "pipe", "ignore"] });
  let session;
  try {
    session = JSON.parse(cli(["auth", "session", "issue", "--scope", "orchestration:read", "--scope", "orchestration:operate",
      "--ttl", "5m", "--label", "nexeloq-quota-guard", "--json"]));
  } catch {
    throw new Error("T3 session was not issued");
  }
  let socket;
  try {
    const response = await fetch(`${origin}/api/auth/websocket-ticket`, { method: "POST",
      headers: { Authorization: `Bearer ${session.token}` }, signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`T3 websocket ticket ${response.status}`);
    const { ticket } = await response.json();
    socket = new WebSocket(`${origin.replace(/^http/, "ws")}/ws?orchestrationProtocol=2&wsTicket=${encodeURIComponent(ticket)}`);
    await new Promise((done, fail) => {
      socket.onopen = done;
      socket.onerror = () => fail(new Error("T3 websocket failed"));
      setTimeout(() => fail(new Error("T3 websocket timeout")), 15_000).unref();
    });
    let id = 0;
    const dispatch = (payload) => new Promise((done, fail) => {
      const requestId = String(++id);
      const timer = setTimeout(() => fail(new Error("T3 command timeout")), 15_000);
      socket.addEventListener("message", (event) => {
        const message = JSON.parse(event.data);
        if (message.requestId !== requestId || message._tag !== "Exit") return;
        clearTimeout(timer);
        message.exit?._tag === "Success" ? done() : fail(new Error("T3 refused the command"));
      });
      socket.send(JSON.stringify({ _tag: "Request", id: requestId, tag: "orchestration.dispatchCommand", payload, headers: [] }));
    });
    return await use(dispatch);
  } finally {
    socket?.close();
    try { cli(["auth", "session", "revoke", session.sessionId]); } catch {}
  }
}

export function commandFor({ threadId, runId, status }) {
  const command = { commandId: `nexeloq-quota-guard:${runId}:${Date.now()}`, threadId, runId };
  // A queued run has no turn to interrupt: it is cancelled and its message dropped.
  if (status === "queued") return { ...command, type: "queued-run.cancel" };
  // holdQueue: a later message must not start the next run by itself.
  return { ...command, type: "run.interrupt", holdQueue: true, reason: "Codex reserve of the account owner (#215)" };
}

export async function interruptRuns(targets, options) {
  await withT3(async (dispatch) => {
    const failed = [];
    // Queued first, so that stopping the active run cannot start one of them.
    for (const run of [...targets].sort((a, b) => (b.status === "queued") - (a.status === "queued"))) {
      await dispatch(commandFor(run)).catch(() => failed.push(run.threadId));
    }
    // One run may have just finished; the others must still have been tried.
    if (failed.length) throw new Error(`not interrupted: ${failed.join(", ")}`);
  }, options);
}

function stopReason({ instances, accountId, reading, config, misses, now }) {
  const protectedAccount = instances.some((i) => isProtected(i, accountId, config));
  if (protectedAccount) {
    if (reading?.denied) return "usage denied by the provider";
    const reserve = ownerReserveFor(accountId, config);
    // A high figure stops at once, however doubtful the rest of the reading is.
    if (["fiveHour", "weekly"].some((w) => reading?.[`${w}Pct`] >= 100 - reserve[`${w}Pct`] - STOP_MARGIN))
      return "reserve is near";
    if (!liveQuota(reading, now)) {
      misses[accountId] = (misses[accountId] ?? 0) + 1;
      return misses[accountId] >= MAX_MISSES ? `no live reading (${reading?.error ?? "incomplete or old"})` : null;
    }
    misses[accountId] = 0;
    return null;
  }
  // Unknown plans are treated as Pro, including when a live read fails.
  const reserve = effectiveWeeklyReserve({ family: "codex", instance: instances[0], policy: config.accounts?.[accountId], config, plan: reading?.plan });
  if (reading?.denied || reading?.weeklyPct >= 100 - reserve - (reserve === 0 ? 0 : STOP_MARGIN)) return "weekly reserve is near";
  if (!liveWeeklyQuota(reading, now)) {
    misses[accountId] = (misses[accountId] ?? 0) + 1;
    return misses[accountId] >= MAX_MISSES ? "no live reading" : null;
  }
  misses[accountId] = 0;
  return null;
}

export async function guardPass({ config, read, runs, interrupt, misses, now }) {
  const accounts = {};
  for (const [instance, accountId] of Object.entries(config.codexInstanceAccounts ?? {}))
    (accounts[accountId] ??= []).push(instance);
  const report = { canInterrupt: true, readings: {}, stopped: [], errors: [] };
  const exempt = new Set(config.quotaGuard?.exemptThreads ?? []);
  await Promise.all(Object.entries(accounts).map(async ([accountId, instances]) => {
    const bound = instances.find((i) => config.codexQuotaBindings?.[i]) ?? instances[0];
    const reading = await read(bound).catch(() => null);
    report.readings[accountId] = reading;
    const reason = stopReason({ instances, accountId, reading, config, misses, now: now ?? new Date() });
    if (!reason) return;
    try {
      const targets = runs().filter((run) => instances.includes(run.instance) &&
        run.createdBy === "agent" && !exempt.has(run.threadId));
      if (!targets.length) return;
      await interrupt(targets);
      report.stopped.push(...targets.map((t) => ({ accountId, threadId: t.threadId, runId: t.runId, reason })));
    } catch (error) {
      report.canInterrupt = false;
      report.errors.push(error.message);
    }
  }));
  return report;
}

// Put the minute-fresh numbers where the owner's bot reads them.
function publishReadings(dir, readings) {
  const file = join(dir, "usage-state.json");
  const state = readUsageState(file);
  if (!state?.accounts) return;
  const next = state.accounts.map((account) => {
    const reading = readings[account.id];
    if (!reading || reading.error) return account;
    const { error, denied, ...rest } = account;
    return { ...rest, ...reading };
  });
  writeJson(file, { ...state, accounts: keepNewerReadings(state.accounts, next) });
}

async function watch({ once = false } = {}) {
  const dir = STATE_DIR;
  const prior = readHeartbeat(dir);
  if (!once && prior?.pid !== process.pid && prior?.pid && alive(prior.pid) && Date.now() - Date.parse(prior.at) < 2 * INTERVAL_MS) return;
  const misses = {};
  let capable = false, checkedAt = 0;
  for (;;) {
    const started = Date.now();
    try {
      const config = readConfig(dir);
      if (!capable || started - checkedAt > CAPABILITY_MS) {
        capable = await withT3(async () => true).catch(() => false);
        checkedAt = started;
      }
      const report = await guardPass({ config, misses, runs: () => activeRuns(), interrupt: interruptRuns,
        read: (instance) => readInstanceQuota(instance, { config, timeout: 20_000 }) });
      try { activeRuns(); } catch { report.canInterrupt = false; report.errors.push("runs not readable"); }
      capable &&= report.canInterrupt;
      writeJson(join(dir, HEARTBEAT), { at: new Date().toISOString(), pid: process.pid, canInterrupt: capable,
        errors: report.errors, stopped: report.stopped });
      publishReadings(dir, report.readings);
      for (const s of report.stopped) console.log(`${new Date().toISOString()} interrupted ${s.threadId} (${s.accountId}): ${s.reason}`);
      for (const e of report.errors) console.error(`quota guard: ${e}`);
      for (const [id, r] of Object.entries(report.readings))
        if (!r || r.error) console.error(`quota guard: ${id} not read: ${r?.error ?? "failed"}`);
    } catch (error) {
      console.error(`quota guard pass failed: ${error.message}`);
    }
    // Orphaned by its dispatcher: leave, the next dispatcher starts a current one.
    if (once || process.ppid === 1) return;
    await new Promise((r) => setTimeout(r, Math.max(5000, INTERVAL_MS - (Date.now() - started))));
  }
}

export function keepQuotaGuard() {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "watch"], { stdio: "inherit" });
  child.on("error", () => {});
  child.on("exit", () => setTimeout(keepQuotaGuard, INTERVAL_MS).unref());
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const command = process.argv[2];
  if (command === "watch" || command === "once") await watch({ once: command === "once" });
  else console.log("usage: quota-guard.mjs watch|once");
}
