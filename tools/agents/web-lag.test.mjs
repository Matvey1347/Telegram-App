import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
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
  const sent = [];
  const send = (text) => sent.push(text);
  assert.equal(alert([{ ok: true, text: "fine" }], { stamp, send }), false);
  assert.equal(alert([{ ok: false, text: "late" }], { stamp, send }), true);
  assert.equal(alert([{ ok: false, text: "late" }], { stamp, send }), false);
  assert.equal(alert([{ ok: false, text: "late" }], { stamp, send, now: Date.now() + 7 * 3_600_000 }), true);
  assert.equal(sent.length, 2);
});

test("a single failed read is retried; a lasting one still fails", async () => {
  let calls = 0;
  assert.equal(await withRetry(async () => { if (++calls < 2) throw new Error("blip"); return "ok"; }, { pauseMs: 0 }), "ok");
  await assert.rejects(withRetry(async () => { throw new Error("down"); }, { pauseMs: 0 }));
});

test("a fetch that keeps failing is reported, not ignored", async () => {
  const [r] = await check({ run: () => { throw new Error("auth"); }, now: NOW });
  assert.equal(r.ok, false);
  assert.match(r.text, /git fetch/);
});
