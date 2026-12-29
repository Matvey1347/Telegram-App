import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SERVICES, alert, check, withRetry } from "./web-lag.mjs";

const repo = (path) => JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), "utf8"));
const NOW = 1_800_000_000_000;
const SHA = "a".repeat(40);
const ago = (min) => String((NOW - min * 60_000) / 1000);
const fake = (log) => (args) => args[0] === "show" ? '{"build":{"watchPatterns":["apps/web/**"]}}' : args[0] === "log" ? log : "";
const one = (log, version = async () => SHA) => check({ services: SERVICES.slice(0, 1), run: fake(log), version, now: NOW });

// Regression (nexeloq-tasks#226): two Vercel builds per merge used up the daily hobby limit.
test("no Vercel project deploys on a push; Railway serves both web apps", () => {
  for (const { config } of SERVICES) {
    assert.equal(repo(config.replace("railway.json", "vercel.json")).git.deploymentEnabled, false);
    assert.ok(repo(config).build.watchPatterns.length);
  }
});

test("lag is the age of the oldest unreleased watched commit", async () => {
  assert.equal((await one(""))[0].ok, true);
  assert.equal((await one(ago(10)))[0].ok, true);
  const [late] = await one(`${ago(5)}\n${ago(90)}`);
  assert.equal(late.ok, false);
  assert.match(late.text, /отстаёт от main на 90 мин/);
});

test("an unreadable production version is a failure", async () => {
  const [r] = await one("", async () => { throw new Error("down"); });
  assert.equal(r.ok, false);
});

test("the owner is told once per 6 hours, only about a problem", () => {
  const stamp = join(mkdtempSync(join(tmpdir(), "web-lag-")), "stamp");
  const fetchFailed = `${stamp}-fetch`;
  const sent = [];
  const send = (text) => sent.push(text);
  assert.equal(alert([{ ok: true, text: "fine" }], { stamp, fetchFailed, send }), false);
  assert.equal(alert([{ ok: false, text: "late" }], { stamp, fetchFailed, send }), true);
  assert.equal(alert([{ ok: false, text: "late" }], { stamp, fetchFailed, send }), false);
  assert.equal(alert([{ ok: false, text: "late" }], { stamp, fetchFailed, send, now: Date.now() + 7 * 3_600_000 }), true);
  assert.equal(sent.length, 2);
});

test("a single failed read is retried; a lasting one still fails", async () => {
  let calls = 0;
  assert.equal(await withRetry(async () => { if (++calls < 2) throw new Error("blip"); return "ok"; }, { pauseMs: 0 }), "ok");
  await assert.rejects(withRetry(async () => { throw new Error("down"); }, { pauseMs: 0 }));
});

const failing = (message) => () => { throw Object.assign(new Error("Command failed"), { stderr: message }); };

test("a fetch that keeps failing is reported and its reason is logged without secrets", async () => {
  const logged = [];
  const [r] = await check({ run: failing("fatal: cannot lock ref\nhttps://bot:hunter2@github.com/x"), now: NOW, fetchPauseMs: 0, log: (line) => logged.push(line) });
  assert.equal(r.ok, false);
  assert.match(r.text, /git fetch/);
  assert.equal(logged.length, 3);
  assert.match(logged[0], /cannot lock ref/);
  assert.doesNotMatch(logged.join(), /hunter2/);
});

// Regression (nexeloq-tasks#234): one failed pass sent the owner a false alarm.
test("the owner hears about a failing fetch only after two passes in a row", async () => {
  const dir = mkdtempSync(join(tmpdir(), "web-lag-"));
  const sent = [];
  const pass = async (run) => alert(await check({ services: SERVICES.slice(0, 1), run, version: async () => SHA, now: NOW, fetchPauseMs: 0, log: () => {} }),
    { stamp: join(dir, "stamp"), fetchFailed: join(dir, "fetch-failed"), send: (text) => sent.push(text) });
  const down = failing("fatal: cannot lock ref");
  assert.equal(await pass(down), false);
  assert.equal(await pass(fake("")), false);
  assert.equal(await pass(down), false);
  assert.equal(existsSync(join(dir, "stamp")), false);
  assert.equal(await pass(down), true);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /git fetch/);
});
