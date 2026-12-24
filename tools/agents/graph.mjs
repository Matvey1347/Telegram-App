#!/usr/bin/env node
// Shared code graph for agents (development tooling only, never runtime).
//
// Executors work in fresh worktrees from origin/main, and graphify-out/ is
// ignored by git, so they would otherwise navigate by grep and burn tokens.
// One canonical graph lives in a dedicated worktree of origin/main:
//   refresh        bring the canonical graph up to origin/main (AST only, no LLM)
//   seed [dir]     clone the canonical graph into dir/graphify-out (APFS clone,
//                  instant) and refresh it incrementally for dir's own checkout
//   status         canonical graph commit vs origin/main
//   maps [dir]     build short per-domain maps into dir/graphify-out/maps/<domain>.md
//                  (refresh and seed run it; maps are never committed)
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { writeMaps } from "./domain-maps.mjs";

import { printAffectedTests } from "./affected-tests.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "..", "..");
const STATE = process.env.NEXELOQ_AGENT_STATE ?? join(homedir(), ".config", "nexeloq-agents");
const SRC = join(STATE, "graph-src");
const STAMP = join(STATE, "graph-refreshed.json");
const LOCK = join(STATE, "graph-refresh.lock");
const MAX_AGE_MS = Number(process.env.NEXELOQ_GRAPH_MAX_AGE_MS ?? 30 * 60 * 1000);

function run(cmd, args, cwd, quiet = true) {
  return spawnSync(cmd, args, { cwd, encoding: "utf8", stdio: quiet ? ["ignore", "pipe", "pipe"] : "inherit" });
}
const git = (args, cwd = SRC) => run("git", args, cwd);

function originSha() {
  run("git", ["fetch", "origin", "main", "-q"], repo);
  return git(["rev-parse", "origin/main"], repo).stdout.trim();
}

function readStamp() {
  try { return JSON.parse(readFileSync(STAMP, "utf8")); } catch { return null; }
}

export function refresh({ force = false } = {}) {
  mkdirSync(STATE, { recursive: true });
  const stamp = readStamp();
  if (!force && stamp && Date.now() - Date.parse(stamp.at) < MAX_AGE_MS && existsSync(join(SRC, "graphify-out", "graph.json"))) {
    return { status: "fresh", sha: stamp.sha };
  }
  // Single flight: a stale lock (crashed run) is ignored after 15 minutes.
  if (existsSync(LOCK) && Date.now() - statSync(LOCK).mtimeMs < 15 * 60 * 1000) return { status: "busy" };
  writeFileSync(LOCK, String(process.pid));
  try {
    const sha = originSha();
    if (!existsSync(SRC)) {
      const added = git(["worktree", "add", "--detach", SRC, sha], repo);
      if (added.status !== 0) return { status: "error", error: added.stderr.trim() };
    } else {
      git(["checkout", "--detach", "-q", sha]);
    }
    if (stamp?.sha === sha && existsSync(join(SRC, "graphify-out", "graph.json"))) {
      writeFileSync(STAMP, JSON.stringify({ sha, at: new Date().toISOString() }));
      return { status: "unchanged", sha };
    }
    const built = run("graphify", ["update", SRC, "--no-cluster"], SRC);
    if (built.status !== 0) return { status: "error", error: (built.stderr || built.stdout).trim().split("\n").slice(-3).join(" | ") };
    writeMaps(SRC, { sha });
    writeFileSync(STAMP, JSON.stringify({ sha, at: new Date().toISOString() }));
    return { status: "refreshed", sha };
  } finally {
    rmSync(LOCK, { force: true });
  }
}

export function seed(dir) {
  const target = resolve(dir ?? process.cwd());
  const result = refresh();
  const graph = join(SRC, "graphify-out");
  if (!existsSync(join(graph, "graph.json"))) return { status: "error", error: "canonical graph missing", refresh: result };
  const out = join(target, "graphify-out");
  rmSync(out, { recursive: true, force: true });
  // -c clones on APFS (no copy); falls back to a normal copy elsewhere.
  const cloned = run("cp", ["-c", "-R", graph, out]);
  if (cloned.status !== 0) run("cp", ["-R", graph, out]);
  // The worktree may differ from origin/main (its own branch work): refresh incrementally.
  const updated = run("graphify", ["update", target, "--no-cluster"], target);
  // Maps are rebuilt for the worktree's own graph so they match its checkout.
  const maps = writeMaps(target, { sha: result.sha });
  return { status: updated.status === 0 ? "seeded" : "seeded-stale", graph: out, refresh: result.status, maps: maps.count ?? 0 };
}

const [command, arg, ...rest] = process.argv.slice(2);
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (command === "refresh") {
    console.log(JSON.stringify(refresh({ force: arg === "--force" })));
  } else if (command === "seed") {
    console.log(JSON.stringify(seed(arg)));
  } else if (command === "status") {
    const stamp = readStamp();
    console.log(JSON.stringify({ canonical: stamp?.sha ?? null, at: stamp?.at ?? null, origin: originSha() }));
  } else if (command === "maps") {
    console.log(JSON.stringify(writeMaps(resolve(arg ?? process.cwd()))));
  } else if (command === "tests") {
    try {
      printAffectedTests(repo, arg === undefined ? [] : [arg, ...rest]);
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  } else {
    console.log("graph.mjs refresh [--force] | seed [dir] | maps [dir] | status | tests [--diff [base or range] | files...]\nRules: docs/agents/MULTI_AGENT.md, section «Граф и расход токенов»");
    process.exitCode = command ? 1 : 0;
  }
}
