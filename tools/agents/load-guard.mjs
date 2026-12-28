#!/usr/bin/env node
// Development-only machine load guard for the owner's Mac (M4 Pro, 14 cores, 24 GB).
// One source of truth for "how loaded is the laptop": it samples load and free
// memory, writes the level to load-level.json, and
//   - busy:     heavy.sh waits before starting a check, the dispatcher starts nobody;
//   - critical: tsc/vitest/jest/eslint already running drop to background priority
//               (efficiency cores, low IO), so the cursor and the apps stay responsive;
//   - ok again: those processes get their normal priority back.
// Nothing is ever stopped or killed, and a dead or stale guard means "ok": it can
// slow development checks but never block work or the publication lane.
// Usage: load-guard.mjs status | watch | install
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir, loadavg } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const LIMITS = { busyLoad: 10, criticalLoad: 18, busyFreeMemPct: 25, criticalFreeMemPct: 12, pollMs: 10_000 };
export const STATE_DIR = join(homedir(), ".config", "nexeloq-agents");
export const LEVEL_FILE = join(STATE_DIR, "load-level.json");

export function levelOf({ load1, freeMemPct }, limits = LIMITS) {
  if (load1 > limits.criticalLoad || freeMemPct < limits.criticalFreeMemPct) return "critical";
  if (load1 > limits.busyLoad || freeMemPct < limits.busyFreeMemPct) return "busy";
  return "ok";
}

// Only dev checks: node running tsc, vitest, jest, eslint, playwright or the Next
// type checker. The agents' own node processes and the apps are never matched.
const HEAVY = /\/typescript\/bin\/tsc\b|\/vitest(?:\.mjs)?\b|\/jest(?:\/bin\/jest|-worker)|\/eslint\b|fork-ts-checker|\/playwright\b/;
const AGENT = /delegate\.mjs|dispatch\.mjs|load-guard\.mjs/;
export function heavyPids(psLines) {
  const out = [];
  for (const line of psLines) {
    const m = /^\s*(\d+)\s+(\S+)\s?(.*)$/.exec(line);
    if (m && /(?:^|\/)node$/.test(m[2]) && !AGENT.test(m[3]) && HEAVY.test(m[3])) out.push(Number(m[1]));
  }
  return out;
}

// Critical: demote every heavy process not yet demoted. Back to ok: restore all.
// Busy: leave things as they are, so a check does not flap between policies.
export function governorPlan({ level, heavy, demoted }) {
  if (level === "critical") return { demote: heavy.filter((p) => !demoted.has(p)), promote: [] };
  if (level === "ok") return { demote: [], promote: heavy.filter((p) => demoted.has(p)) };
  return { demote: [], promote: [] };
}

export function readSample() {
  const free = Number(execFileSync("sysctl", ["-n", "kern.memorystatus_level"], { encoding: "utf8" }));
  return { load1: Number(loadavg()[0].toFixed(1)), freeMemPct: Number.isFinite(free) ? free : 100 };
}

const psLines = () => execFileSync("ps", ["-Ao", "pid=,args="], { encoding: "utf8", maxBuffer: 32 << 20 }).split("\n");
const setPolicy = (flag, pid) => { try { execFileSync("taskpolicy", [flag, "-p", String(pid)], { stdio: "ignore" }); } catch {} };

function writeLevel(data, file = LEVEL_FILE) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(data));
  renameSync(`${file}.tmp`, file);
}

function watch() {
  const demoted = new Set();
  let last = "";
  const tick = () => {
    const sample = readSample();
    const level = levelOf(sample);
    const heavy = heavyPids(psLines());
    for (const pid of demoted) if (!heavy.includes(pid)) demoted.delete(pid);
    const { demote, promote } = governorPlan({ level, heavy, demoted });
    for (const pid of demote) { setPolicy("-b", pid); demoted.add(pid); }
    for (const pid of promote) { setPolicy("-B", pid); demoted.delete(pid); }
    writeLevel({ level, ...sample, heavy: heavy.length, demoted: demoted.size, at: new Date().toISOString() });
    if (level !== last) { console.log(`${new Date().toISOString()} ${level} load=${sample.load1} free=${sample.freeMemPct}% heavy=${heavy.length}`); last = level; }
  };
  tick();
  setInterval(() => { try { tick(); } catch (e) { console.error(e.message); } }, LIMITS.pollMs);
}

// Copies the guard and heavy.sh next to the other machine-local agent files and
// starts the LaunchAgent. Run again after the files change.
function install() {
  const here = dirname(fileURLToPath(import.meta.url));
  const label = "com.nexeloq.load-guard";
  const guard = join(STATE_DIR, "load-guard.mjs");
  const heavy = join(STATE_DIR, "heavy.sh");
  mkdirSync(STATE_DIR, { recursive: true });
  if (existsSync(heavy) && !existsSync(`${heavy}.bak-before-load-guard`)) copyFileSync(heavy, `${heavy}.bak-before-load-guard`);
  copyFileSync(join(here, "load-guard.mjs"), guard);
  copyFileSync(join(here, "heavy.sh"), heavy);
  execFileSync("chmod", ["755", guard, heavy]);
  const plist = join(homedir(), "Library", "LaunchAgents", `${label}.plist`);
  const log = join(STATE_DIR, "load-guard.log");
  writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array><string>${process.execPath}</string><string>${guard}</string><string>watch</string></array>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
<key>StandardOutPath</key><string>${log}</string>
<key>StandardErrorPath</key><string>${log}</string>
</dict></plist>
`);
  const domain = `gui/${process.getuid()}`;
  try { execFileSync("launchctl", ["bootout", `${domain}/${label}`], { stdio: "ignore" }); } catch {}
  execFileSync("launchctl", ["bootstrap", domain, plist]);
  console.log(`installed ${label}; log ${log}`);
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const cmd = process.argv[2] ?? "status";
  if (cmd === "watch") watch();
  else if (cmd === "install") install();
  else {
    const sample = readSample();
    console.log(JSON.stringify({ level: levelOf(sample), ...sample, heavy: heavyPids(psLines()).length, limits: LIMITS }));
  }
}
