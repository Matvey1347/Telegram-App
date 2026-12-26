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

// Every writer rereads the ledger while holding this lock. A busy or corrupt
// ledger fails closed: a later collection can retry without erasing history.
export function saveDailyLedger(dir, rows, timeZone) {
  mkdirSync(dir, { recursive: true });
  const lock = join(dir, "usage-daily.lock");
  for (let attempt = 0; ; attempt++) {
    try { mkdirSync(lock); break; }
    catch (error) {
      if (error.code !== "EEXIST" || attempt >= 100) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
  }
  let temporary;
  try {
    const previous = readDailyLedger(dir);
    if (previous && previous.timeZone !== timeZone) throw new Error("Daily usage timezone changed");
    const merged = new Map((previous?.rows ?? []).map((row) => [key(row), row]));
    for (const row of rows) {
      const old = merged.get(key(row));
      if (!old || row.tokens >= old.tokens) merged.set(key(row), old?.task != null && row.task == null ? { ...row, task: old.task, role: old.role } : row);
    }
    temporary = join(dir, `.usage-daily-${randomUUID()}.tmp`);
    writeFileSync(temporary, JSON.stringify({ timeZone, rows: [...merged.values()] }), { mode: 0o600, flag: "wx" });
    renameSync(temporary, join(dir, name));
  } finally {
    if (temporary) rmSync(temporary, { force: true });
    rmSync(lock, { recursive: true, force: true });
  }
}
