import { readFileSync, renameSync, writeFileSync } from "node:fs";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { stripVTControlCharacters } from "node:util";
import { processStartedAt } from "./dev-launcher-ownership.mjs";

// The API supervisor of the local preview writes here what its latest build
// came to, and restarts its watcher on RESTART_SIGNAL (task 9978). The type
// checker behind `nest start --watch` runs in its own process and never learns
// that packages/shared changed (webpack keeps it external), so only a new
// watcher can compile code that uses a new shared export.
export const RESTART_SIGNAL = "SIGUSR2";
const MAX_ERRORS = 5;

/** Writer side, owned by the supervisor. Phases: building, failed, compiled, ready, unhealthy. */
export function createApiBuildStatus(file, workspace) {
  const status = { pid: process.pid, startedAt: processStartedAt(process.pid), workspace, watcherStartedAt: 0, phase: "building", errors: [], since: "" };
  let found = [];
  const update = (patch) => {
    Object.assign(status, patch, { since: new Date().toISOString() });
    // Readers never see a half-written file.
    writeFileSync(`${file}.tmp`, JSON.stringify(status), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  };
  return {
    watcherStarted() {
      found = [];
      update({ phase: "building", watcherStartedAt: Date.now() });
    },
    /** Follows the watcher's output. The errors of the last finished build stay until a build succeeds. */
    line(raw) {
      const line = stripVTControlCharacters(raw).trim();
      const place = /^ERROR in (.+)$/u.exec(line)?.[1];
      if (place) found.push(place);
      else if (/^TS\d+: /u.test(line) && found.length) found.push(`${found.pop()} ${line}`);
      else if (/Webpack is building your sources/u.test(line)) {
        found = [];
        update({ phase: "building" });
      } else if (/webpack \S+ compiled with \d+ errors?/u.test(line)) {
        update({ phase: "failed", errors: found.length ? found.slice(0, MAX_ERRORS) : [line] });
        found = [];
      } else if (/webpack \S+ compiled (?:successfully|with \d+ warnings?)/u.test(line)) update({ phase: "compiled", errors: [] });
    },
    /** The health check of a compiled build ended; it says nothing about a build that came after it. */
    settled(phase) {
      if (status.phase === "compiled") update({ phase });
    },
  };
}

/** What the latest supervisor of `workspace` wrote, running or not: a failure must outlive a launcher that gave up on it. */
export function readLastApiBuild(file, workspace) {
  try {
    const status = JSON.parse(readFileSync(file, "utf8"));
    return status.workspace === workspace ? status : null;
  } catch {
    return null;
  }
}

/** The same status when its supervisor is alive, or null (not running, another checkout, a reused PID). */
export function readApiBuild(file, workspace) {
  const status = readLastApiBuild(file, workspace);
  return status?.startedAt && processStartedAt(status.pid) === status.startedAt ? status : null;
}

/** Asks the supervisor for a new watcher; returns the moment to wait from, or null when there is no one to ask. */
export function requestApiRestart(file, workspace) {
  const status = readApiBuild(file, workspace);
  if (!status) return null;
  const since = Date.now();
  process.kill(status.pid, RESTART_SIGNAL);
  return since;
}

/** Loud lines when the latest finished build failed or does not answer; empty otherwise. */
export function apiBuildProblem(status) {
  if (status?.errors.length) return [`!!! СБОРКА API УПАЛА (${status.since}), отвечает прежняя сборка или никакая:`, ...status.errors.map((error) => `!!!   ${error}`)];
  if (status?.phase === "unhealthy") return [`!!! API НЕ ОТВЕЧАЕТ после сборки (${status.since}), подробности в stack.log`];
  return [];
}

/** Rejects as soon as a build started at or after `since` fails; stops quietly when `signal` is aborted. */
export async function rejectOnApiFailure(file, workspace, { since, signal, intervalMs = 500 }) {
  while (!signal.aborted) {
    const status = readLastApiBuild(file, workspace);
    if (status?.watcherStartedAt >= since && ["failed", "unhealthy"].includes(status.phase)) throw new Error(apiBuildProblem(status).join("\n"));
    await delay(intervalMs);
  }
}

/**
 * Resolves once a watcher started at or after `since` has built the API without
 * errors and the new process answers. A later restart by another command counts
 * too, also of the whole stack, during which the status is briefly gone.
 */
export async function waitForApiBuild(file, workspace, { since, timeoutMs = 4 * 60_000, intervalMs = 500, goneMs = 60_000 }) {
  const deadline = Date.now() + timeoutMs;
  let seenAt = Date.now();
  for (;;) {
    const status = readApiBuild(file, workspace);
    if (status) seenAt = Date.now();
    else if (Date.now() - seenAt >= goneMs) throw new Error("API превью остановился во время сборки, подробности в stack.log");
    if (status?.watcherStartedAt >= since) {
      if (status.phase === "ready") return;
      if (["failed", "unhealthy"].includes(status.phase)) throw new Error(apiBuildProblem(status).join("\n"));
    }
    if (Date.now() >= deadline) throw new Error(`Сборка API не закончилась за ${Math.round(timeoutMs / 1000)} с (${status?.phase ?? "API не запущен"}), итог покажет --status`);
    await delay(intervalMs);
  }
}
