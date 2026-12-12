import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const script = new URL("./graph.mjs", import.meta.url).pathname;

function run(state, ...args) {
  const res = spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env: { ...process.env, NEXELOQ_AGENT_STATE: state } });
  return { status: res.status, out: res.stdout.trim() };
}

test("refresh is a no-op while the canonical graph is younger than the max age", () => {
  const state = mkdtempSync(join(tmpdir(), "graph-state-"));
  mkdirSync(join(state, "graph-src", "graphify-out"), { recursive: true });
  writeFileSync(join(state, "graph-src", "graphify-out", "graph.json"), "{}");
  writeFileSync(join(state, "graph-refreshed.json"), JSON.stringify({ sha: "abc123", at: new Date().toISOString() }));
  const res = run(state, "refresh");
  assert.deepEqual(JSON.parse(res.out), { status: "fresh", sha: "abc123" });
});

test("seed clones the canonical graph into the target directory", () => {
  const state = mkdtempSync(join(tmpdir(), "graph-state-"));
  mkdirSync(join(state, "graph-src", "graphify-out"), { recursive: true });
  writeFileSync(join(state, "graph-src", "graphify-out", "graph.json"), '{"nodes":[]}');
  writeFileSync(join(state, "graph-refreshed.json"), JSON.stringify({ sha: "abc123", at: new Date().toISOString() }));
  const target = mkdtempSync(join(tmpdir(), "graph-target-"));
  const res = run(state, "seed", target);
  const parsed = JSON.parse(res.out);
  assert.match(parsed.status, /^seeded/);
  assert.equal(parsed.refresh, "fresh");
});

test("help is printed without a command", () => {
  const res = run(mkdtempSync(join(tmpdir(), "graph-state-")));
  assert.equal(res.status, 0);
  assert.match(res.out, /refresh/);
});
