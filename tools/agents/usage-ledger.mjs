import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";

const name = "usage-daily.json";
const key = (row) => `${row.session}\0${row.day}\0${row.model}`;

export function readDailyLedger(dir) {
  const file = join(dir, name);
  if (!existsSync(file)) return null;
  const ledger = JSON.parse(readFileSync(file, "utf8"));
  if (!ledger || typeof ledger.timeZone !== "string" || !Array.isArray(ledger.rows)) throw new Error("Invalid daily usage ledger");
  return ledger;
}

function withDailyLock(dir, action) {
  mkdirSync(dir, { recursive: true });
  const lock = join(dir, "usage-daily.lock");
  for (let attempt = 0; ; attempt++) {
    try {
      mkdirSync(lock);
      try { writeFileSync(join(lock, "owner.json"), JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString() }), { flag: "wx", mode: 0o600 }); }
      catch (error) { rmSync(lock, { recursive: true, force: true }); throw error; }
      break;
    }
    catch (error) {
      if (error.code !== "EEXIST" || attempt >= 100) throw error;
      const recovery = `${lock}.recovery`;
      try {
        mkdirSync(recovery);
        try {
          const owner = JSON.parse(readFileSync(join(lock, "owner.json"), "utf8"));
          if (Number.isInteger(owner.pid) && owner.pid > 0) {
            try { process.kill(owner.pid, 0); }
            catch (probe) { if (probe.code === "ESRCH") rmSync(lock, { recursive: true, force: true }); }
          }
        } finally { rmSync(recovery, { recursive: true, force: true }); }
      } catch {}
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
  }
  try { return action(); }
  finally { rmSync(lock, { recursive: true, force: true }); }
}

export function quarantineDailyLedger(dir) {
  return withDailyLock(dir, () => {
    try { readDailyLedger(dir); return false; }
    catch {
      renameSync(join(dir, name), join(dir, `usage-daily.quarantine-${randomUUID()}.json`));
      return true;
    }
  });
}

// Every writer rereads the ledger while holding the lock.
export function saveDailyLedger(dir, rows, timeZone, confirmed = true, incomplete = false, observedSessions = [], observedAt = "") {
  return withDailyLock(dir, () => {
  let temporary;
  try {
    const previous = readDailyLedger(dir);
    const rebucket = previous && !previous.confirmed && confirmed && previous.timeZone !== timeZone;
    if (previous && !rebucket && previous.timeZone !== timeZone) throw new Error("Daily usage timezone changed");
    const merged = new Map((rebucket ? [] : previous?.rows ?? []).map((row) => [key(row), row]));
    const versions = { ...(previous?.sessionVersions ?? {}) };
    const freshSessions = new Set(observedSessions.filter((session) => !versions[session] || observedAt >= versions[session]));
    for (const [rowKey, row] of merged) if (row.kind === "undated" && freshSessions.has(row.session)) merged.delete(rowKey);
    for (const row of rows) {
      if (row.kind === "undated" && versions[row.session] && observedAt < versions[row.session]) continue;
      const old = merged.get(key(row));
      if (!old || row.tokens >= old.tokens) merged.set(key(row), old?.task != null && row.task == null ? { ...row, task: old.task, role: old.role } : row);
    }
    for (const session of freshSessions) versions[session] = observedAt;
    temporary = join(dir, `.usage-daily-${randomUUID()}.tmp`);
    writeFileSync(temporary, JSON.stringify({ timeZone, confirmed, incomplete: incomplete || previous?.incomplete || false, rows: [...merged.values()], sessionVersions: versions, preliminary: rebucket ? previous.rows : previous?.preliminary ?? [] }), { mode: 0o600, flag: "wx" });
    renameSync(temporary, join(dir, name));
  } finally {
    if (temporary) rmSync(temporary, { force: true });
  }
  });
}
