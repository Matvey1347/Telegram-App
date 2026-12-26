import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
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
  const prefix = "usage-daily.lock.";
  const numbers = () => readdirSync(dir).filter((entry) => /^usage-daily\.lock\.\d+$/.test(entry)).map((entry) => Number(entry.slice(prefix.length))).filter(Number.isSafeInteger);
  let owned;
  const deadline = Date.now() + 10_000;
  for (;;) {
    if (Date.now() >= deadline) throw new Error("Daily usage ledger is busy");
    const current = Math.max(0, ...numbers());
    let free = current === 0;
    if (current) {
      try {
        const owner = JSON.parse(readFileSync(join(dir, `${prefix}${current}`), "utf8"));
        free = owner.released === true;
        if (!free && Number.isInteger(owner.pid) && owner.pid > 0) {
          try { process.kill(owner.pid, 0); } catch (error) { if (error.code === "ESRCH") free = true; }
        }
      } catch {}
    }
    if (!free) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
      continue;
    }
    const candidate = current + 1, file = join(dir, `${prefix}${candidate}`), temporary = join(dir, `.usage-lock-${randomUUID()}.tmp`);
    try {
      writeFileSync(temporary, JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString() }), { flag: "wx", mode: 0o600 });
      linkSync(temporary, file);
      if (Math.max(...numbers()) !== candidate) { rmSync(file, { force: true }); continue; }
      owned = file;
      for (const n of numbers()) if (n < candidate) rmSync(join(dir, `${prefix}${n}`), { force: true });
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
    finally { rmSync(temporary, { force: true }); }
  }
  try { return action(); }
  finally {
    const temporary = join(dir, `.usage-lock-${randomUUID()}.tmp`);
    try { writeFileSync(temporary, JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString(), released: true }), { flag: "wx", mode: 0o600 }); renameSync(temporary, owned); }
    finally { rmSync(temporary, { force: true }); }
  }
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
export function saveDailyLedger(dir, rows, timeZone, confirmed = true, incomplete = false, observedSessions = [], observedAt = "", preliminaryIncomplete = true) {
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
    const latest = Math.max(Date.parse(previous?.observedAt) || 0, Date.parse(observedAt) || 0);
    if (latest) for (const [rowKey, row] of merged) {
      const date = Date.parse(row.kind === "undated" ? row.toDay : row.day);
      if (Number.isFinite(date) && date < latest - 121 * 86_400_000) merged.delete(rowKey);
    }
    const retainedSessions = new Set([...merged.values()].map((row) => row.session));
    for (const session of observedSessions) retainedSessions.add(session);
    for (const session of Object.keys(versions)) if (!retainedSessions.has(session)) delete versions[session];
    temporary = join(dir, `.usage-daily-${randomUUID()}.tmp`);
    const stale = previous?.observedAt && observedAt < previous.observedAt;
    const preliminary = stale ? previous.preliminary ?? [] : preliminaryIncomplete ? (rebucket ? previous.rows : previous?.preliminary ?? []).filter((row) => Date.parse(row.kind === "undated" ? row.toDay : row.day) >= Date.parse(observedAt) - 119 * 86_400_000) : [];
    writeFileSync(temporary, JSON.stringify({ timeZone, confirmed, observedAt: stale ? previous.observedAt : observedAt, incomplete: incomplete || previous?.incomplete || false, rows: [...merged.values()], sessionVersions: versions, preliminary }), { mode: 0o600, flag: "wx" });
    renameSync(temporary, join(dir, name));
  } finally {
    if (temporary) rmSync(temporary, { force: true });
  }
  });
}
