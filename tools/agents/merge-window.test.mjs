import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { DEPLOY_MARGIN_MINUTES, SQL, decide, main, readSchedule } from "./merge-window.mjs";

const at = (hhmm) => new Date(`2026-01-10T${hhmm}:00.000Z`);
const ad = (hhmm, status = "SCHEDULED") => ({ kind: "ad", status, scheduledAt: at(hhmm).toISOString() });
const vp = (hhmm, status = "SCHEDULED") => ({ kind: "vp", status, scheduledAt: at(hhmm).toISOString() });
const can = (now, rows) => decide({ now: at(now), rows }).allowed;

test("deploy margin covers the longest measured merge-to-live time", () => {
  assert.equal(DEPLOY_MARGIN_MINUTES, 15);
});

test("allowed well before and after a publication, blocked around it", () => {
  assert.equal(can("10:00", [ad("12:00")]), true);
  assert.equal(can("11:45", [ad("12:00")]), false);
  assert.equal(can("12:00", [vp("12:00")]), false);
  assert.equal(can("12:15", [vp("12:00", "ACTIVE")]), false);
  assert.equal(can("13:00", [vp("12:00", "ACTIVE")]), true);
});

test("window edges: 30 minutes after is free, a deploy may not reach the 30 minutes before", () => {
  assert.equal(can("12:29", [ad("12:00", "PUBLISHED")]), false);
  assert.equal(can("12:30", [ad("12:00", "PUBLISHED")]), true);
  assert.equal(can("11:30", [ad("12:00")]), false);
  assert.equal(can("11:20", [ad("12:00")]), false); // outside +-30, but the API restarts inside
  assert.equal(can("11:15", [ad("12:00")]), false);
  assert.equal(can("11:14", [ad("12:00")]), true);
});

test("the end time joins windows that leave no room for a deploy between them", () => {
  const joined = decide({ now: at("11:45"), rows: [vp("13:00"), ad("12:00")] });
  assert.deepEqual([joined.until.toISOString(), joined.kind], [at("13:30").toISOString(), "ad"]);
  const apart = decide({ now: at("11:45"), rows: [vp("14:00"), ad("12:00")] });
  assert.equal(apart.until.toISOString(), at("12:30").toISOString());
  const seconds = decide({ now: at("12:00"), rows: [{ ...ad("12:00"), scheduledAt: "2026-01-10T12:00:20.000Z" }] });
  assert.equal(seconds.until.toISOString(), at("12:31").toISOString());
});

test("drafts and cancelled publications do not block; every other status does, unknown included", () => {
  for (const status of ["DRAFT", "CANCELLED"]) {
    assert.equal(can("12:00", [ad("12:00", status), vp("12:00", status)]), true, status);
  }
  for (const status of ["RESERVED", "SCHEDULED", "PUBLISHED", "COMPLETED", "MISSED", "ACTIVE", "RESCHEDULING", "NEW_ONE"]) {
    assert.equal(can("12:00", [ad("12:00", status)]), false, status);
  }
});

test("allowed answer names the moment the next window closes the door", () => {
  assert.equal(decide({ now: at("10:00"), rows: [ad("12:00")] }).before.toISOString(), at("11:15").toISOString());
  assert.equal(decide({ now: at("10:00"), rows: [] }).before, null);
});

const SECRET = "pa55-secret";
const envFile = () => {
  const file = join(mkdtempSync(join(tmpdir(), "merge-window-")), ".env");
  writeFileSync(file, `DATABASE_URL_PRODUCTION="postgresql://someone:${SECRET}@db.example.invalid/prod?sslmode=require"\n`);
  return file;
};
const answer = (now, rows) => ({ status: 0, stdout: `${JSON.stringify({ now: at(now).toISOString(), rows })}\n`, stderr: "" });
const run = async (spawn, file = envFile()) => {
  const lines = [];
  const code = await main({ log: (line) => lines.push(line), read: () => readSchedule({ envFile: file, spawn }) });
  return { code, text: lines.join("\n") };
};

test("exit codes and both time zones", async () => {
  const yes = await run(() => answer("10:00", [ad("12:00")]));
  assert.equal(yes.code, 0);
  assert.match(yes.text, /^можно/);
  assert.match(yes.text, /11:15 UTC \(13:15 Киев\)/);
  const no = await run(() => answer("11:45", [vp("12:00")]));
  assert.equal(no.code, 1);
  assert.match(no.text, /^нельзя до 12:30 UTC \(14:30 Киев\).*ВП/);
});

test("a read that crosses into the window is not an allowed answer", async () => {
  const ticks = [0, 3_000];
  const lines = [];
  const read = () => ({ now: new Date("2026-01-10T11:14:59.000Z"), rows: [ad("12:00")] });
  assert.equal(await main({ log: (line) => lines.push(line), read, timer: () => ticks.shift() }), 1);
});

test("the query covers every place a time is kept, in the public schema only", () => {
  for (const part of ["$.publisherPublications[*].placements[*].scheduledAt", "$.publisherPlacements[*].scheduledAt", '"scheduleTargetAt"', "$[*].managedPostId", '"scheduleIntentTimes"', "IN ('SCHEDULED', 'PUBLISHING')", "pg_input_is_valid"]) {
    assert.ok(SQL.includes(part), part); // a plan's own scheduledAt is only its earliest channel
  }
  for (const table of ["TelegramAdSalePlacement", "CrossPromotionPlan", "TelegramManagedPost"]) {
    assert.equal(SQL.split(`"${table}"`).length, SQL.split(`public."${table}"`).length, table);
  }
});

test("an unavailable source is never an allowed answer and leaks nothing", async () => {
  const failures = [
    () => ({ status: 2, stdout: "", stderr: `connection to someone:${SECRET}@db.example.invalid failed` }),
    () => ({ status: null, error: new Error(SECRET), stdout: "", stderr: "" }),
    () => ({ status: 0, stdout: "", stderr: "" }),
    () => ({ status: 0, stdout: "{}", stderr: "" }),
    () => answer("10:00", [{ kind: "ad", status: "SCHEDULED", scheduledAt: null }]),
    () => { throw new Error(SECRET); },
  ];
  for (const spawn of failures) {
    const { code, text } = await run(spawn);
    assert.equal(code, 2);
    assert.match(text, /^не удалось проверить/);
    assert.doesNotMatch(text, /можно|pa55|someone|example/);
  }
  assert.equal((await run(() => answer("10:00", []), "/nonexistent/.env")).code, 2);
});

test("the read is read-only and the password travels in neither argv nor SQL", () => {
  let call;
  readSchedule({ envFile: envFile(), spawn: (...args) => { call = args; return answer("10:00", []); } });
  const [command, args, options] = call;
  assert.equal(command, "psql");
  assert.doesNotMatch(JSON.stringify([args, options.input]), new RegExp(SECRET));
  assert.equal(options.env.PGPASSWORD, SECRET);
  assert.match(options.env.PGOPTIONS, /default_transaction_read_only=on/);
  assert.match(SQL, /^BEGIN READ ONLY;/);
  assert.doesNotMatch(SQL, /\b(insert|update|delete|alter|drop|create)\b/i);
  assert.ok(options.timeout <= 30_000);
});

test("the command itself exits 2 when it cannot find the connection", () => {
  const cwd = mkdtempSync(join(tmpdir(), "merge-window-repo-"));
  execFileSync("git", ["init", "-q"], { cwd });
  const script = fileURLToPath(new URL("./merge-window.mjs", import.meta.url));
  const link = join(cwd, "link.mjs"); // started through a symlink it must not end silently with 0
  symlinkSync(script, link);
  for (const path of [script, link]) {
    const result = spawnSync(process.execPath, [path], { cwd, encoding: "utf8" });
    assert.equal(result.status, 2, path);
    assert.match(result.stdout, /^не удалось проверить/);
  }
});
