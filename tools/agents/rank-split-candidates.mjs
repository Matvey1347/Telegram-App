#!/usr/bin/env node
// R76 step 1: rank production files over 500 lines.
//   score  = churn(90d) x lines x (dependents + 1)   dependents from graphify-out/graph.json
//   tokens = estimated tokens agents spent Reading the file (Claude transcripts, 90d, chars/4)
// Read-only. Usage: node tools/agents/rank-split-candidates.mjs [topN] [--by=score|tokens]
// Needs `node tools/agents/graph.mjs seed` first (graphify-out/graph.json).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";

const args = process.argv.slice(2);
const top = Number(args.find((a) => /^\d+$/.test(a)) ?? 20);
const by = (args.find((a) => a.startsWith("--by=")) ?? "--by=score").slice(5);
const sh = (c) => execSync(c, { maxBuffer: 1e9 }).toString();

const over = sh("node scripts/quality/check-architecture.mjs 2>&1 || true")
  .split("\n").map((l) => l.match(/^- (.*): (\d+) lines/)).filter(Boolean)
  .map((m) => [m[1], Number(m[2])]);
const overSet = new Set(over.map(([f]) => f));

const churn = new Map();
for (const f of sh(`git log --since="90 days ago" --name-only --pretty=format: -- apps packages products`).split("\n"))
  if (f) churn.set(f, (churn.get(f) ?? 0) + 1);

// dependents: distinct other files with an edge into any node of the file
const graph = JSON.parse(fs.readFileSync("graphify-out/graph.json", "utf8"));
const nodeFile = new Map(graph.nodes.map((n) => [n.id, n.source_file]));
const REL = new Set(["imports_from", "imports", "re_exports", "dynamic_import", "calls", "references", "inherits", "implements", "extends", "indirect_call"]);
const deps = new Map();
for (const e of graph.links) {
  if (!REL.has(e.relation)) continue;
  const tf = nodeFile.get(typeof e.target === "object" ? e.target.id : e.target);
  if (!tf || !overSet.has(tf) || e.source_file === tf) continue;
  if (!deps.has(tf)) deps.set(tf, new Set());
  deps.get(tf).add(e.source_file);
}

// tokens read: Claude transcripts of this repo's worktrees, last 90 days
const root = process.cwd();
const tokens = new Map();
const cutoff = Date.now() - 90 * 864e5;
const base = path.join(os.homedir(), ".claude/projects");
const rel = (p) => {
  const m = p.match(/(?:^|\/)((?:apps|packages|products)\/.+)$/);
  return m ? m[1] : null;
};
for (const dir of fs.existsSync(base) ? fs.readdirSync(base) : []) {
  if (!dir.includes("Telegram-App")) continue;
  for (const name of fs.readdirSync(path.join(base, dir))) {
    if (!name.endsWith(".jsonl")) continue;
    const file = path.join(base, dir, name);
    if (fs.statSync(file).mtimeMs < cutoff) continue;
    const reads = new Map();
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      if (!line) continue;
      let m; try { m = JSON.parse(line); } catch { continue; }
      const c = m.message?.content;
      if (!Array.isArray(c)) continue;
      for (const b of c) {
        if (b.type === "tool_use" && b.name === "Read" && b.input?.file_path) reads.set(b.id, rel(b.input.file_path));
        else if (b.type === "tool_result" && reads.get(b.tool_use_id)) {
          const f = reads.get(b.tool_use_id);
          const len = typeof b.content === "string" ? b.content.length : JSON.stringify(b.content ?? "").length;
          tokens.set(f, (tokens.get(f) ?? 0) + Math.round(len / 4));
        }
      }
    }
  }
}

const rows = over.map(([f, lines]) => {
  const c = churn.get(f) ?? 0, d = deps.get(f)?.size ?? 0;
  return { f, lines, churn: c, dependents: d, tokens: tokens.get(f) ?? 0, score: c * lines * (d + 1) };
}).sort((a, b) => (by === "tokens" ? b.tokens - a.tokens : b.score - a.score));
console.log("score|tokens|lines|churn|dependents|file");
for (const r of rows.slice(0, top)) console.log([r.score, r.tokens, r.lines, r.churn, r.dependents, r.f].join("|"));
