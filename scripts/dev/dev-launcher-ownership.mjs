import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { terminateDevChildren } from "./dev-process-termination.mjs";

export function processStartedAt(pid) {
  try {
    return execFileSync("ps", ["-p", String(pid), "-o", "lstart="], {
      encoding: "utf8",
      // The start time is compared between processes that can have different locales.
      env: { ...process.env, LC_ALL: "C" },
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

function registryDirectory(workspace) {
  const key = createHash("sha256").update(realpathSync(workspace)).digest("hex").slice(0, 24);
  return join(tmpdir(), `telegram-dev-launchers-${key}`);
}

/** Returns a function that adds a detached child to the record, for `stopOrphanedDevChildren`. */
export function registerDevLauncher(ports, workspace = process.cwd(), { database } = {}) {
  if (process.platform === "win32") return () => undefined;
  const startedAt = processStartedAt(process.pid);
  if (!startedAt) throw new Error("Could not identify this local dev launcher");
  const directory = registryDirectory(workspace);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, `${process.pid}.json`);
  const children = [];
  const write = () => writeFileSync(file, JSON.stringify({ startedAt, ports, database, children }), { mode: 0o600 });
  write();
  process.once("exit", () => rmSync(file, { force: true }));
  return (pid) => {
    children.push({ pid, startedAt: processStartedAt(pid) });
    write();
  };
}

/** Ends the children of launchers of this workspace that died without their shutdown hooks (SIGKILL). */
export async function stopOrphanedDevChildren(workspace = process.cwd()) {
  if (process.platform === "win32") return;
  const directory = registryDirectory(workspace);
  const files = existsSync(directory) ? readdirSync(directory) : [];
  for (const name of files) {
    if (!/^[1-9]\d*\.json$/u.test(name)) continue;
    let record;
    try {
      record = JSON.parse(readFileSync(join(directory, name), "utf8"));
    } catch {
      // A launcher that vanished while being read has stopped its own children.
      continue;
    }
    if (!record.startedAt || processStartedAt(Number(name.slice(0, -5))) === record.startedAt) continue;
    const orphans = (record.children ?? []).filter(({ pid, startedAt }) => startedAt && processStartedAt(pid) === startedAt);
    await terminateDevChildren(orphans.map(({ pid }) => ({ pid, kill: () => undefined })));
    rmSync(join(directory, name), { force: true });
  }
}

/** PIDs of live launchers of this workspace that registered any of `ports` (verified by process start time). */
export const findRegisteredDevLaunchers = (ports, workspace = process.cwd()) =>
  findRegisteredDevLauncherRecords(ports, workspace).map(({ pid }) => pid);

/** The same launchers with the local database each one serves (absent when it did not register one). */
export function findRegisteredDevLauncherRecords(ports, workspace = process.cwd()) {
  if (process.platform === "win32") return [];
  let files;
  try {
    files = readdirSync(registryDirectory(workspace));
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const found = [];
  for (const name of files) {
    if (!/^[1-9]\d*\.json$/u.test(name)) continue;
    const pid = Number(name.slice(0, -5));
    if (pid === process.pid) continue;
    try {
      const record = JSON.parse(readFileSync(join(registryDirectory(workspace), name), "utf8"));
      if (record.startedAt && processStartedAt(pid) === record.startedAt && record.ports.some((port) => ports.includes(port))) found.push({ pid, database: record.database });
    } catch {
      // A launcher that vanished while being read is simply not running.
    }
  }
  return found;
}

/** `except`: the PID of a launcher to leave running. */
export async function stopRegisteredDevLaunchers(ports, workspace = process.cwd(), { except } = {}) {
  if (process.platform === "win32") return;
  await stopOrphanedDevChildren(workspace);
  const directory = registryDirectory(workspace);
  let files;
  try {
    files = readdirSync(directory);
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  const stopping = [];
  for (const name of files) {
    if (!/^[1-9]\d*\.json$/u.test(name)) continue;
    const pid = Number(name.slice(0, -5));
    if (pid === process.pid || pid === except) continue;
    const file = join(directory, name);
    let record;
    try {
      record = JSON.parse(readFileSync(file, "utf8"));
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
    if (!record.startedAt || processStartedAt(pid) !== record.startedAt) {
      rmSync(file, { force: true });
      continue;
    }
    if (!record.ports.some((port) => ports.includes(port))) continue;
    try {
      process.kill(pid, "SIGTERM");
      // A terminal-suspended launcher needs to resume to run its shutdown hooks.
      process.kill(pid, "SIGCONT");
      stopping.push({ pid, ...record });
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
  }
  if (!stopping.length) return;
  // The old launcher owns tunnels, detached watchers and local webhook cleanup.
  const deadline = Date.now() + 22_000;
  let active = stopping;
  while (active.length && Date.now() < deadline) {
    active = active.filter(({ pid, startedAt }) => processStartedAt(pid) === startedAt);
    if (active.length) await delay(150);
  }
  if (active.length) {
    throw new Error(`Previous local dev launcher is still stopping (PID ${active.map(({ pid }) => pid).join(", ")}).`);
  }
  console.log(`Stopped previous local dev launchers: ${stopping.map(({ pid }) => pid).join(", ")}.`);
}
