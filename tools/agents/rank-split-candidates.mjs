#!/usr/bin/env node
// R76 step 1: rank production files over 500 lines by churn(90d) x size x log2(dependents+2).
// Read-only. Usage: node tools/agents/rank-split-candidates.mjs [topN]
import fs from "node:fs";
import { execSync } from "node:child_process";

const top = Number(process.argv[2] ?? 20);
const sh = (c) => execSync(c, { maxBuffer: 1e9 }).toString();
const over = sh("node scripts/quality/check-architecture.mjs 2>&1 || true")
  .split("\n")
  .map((l) => l.match(/^- (.*): (\d+) lines/))
  .filter(Boolean)
  .map((m) => [m[1], Number(m[2])]);
const churn = new Map();
for (const f of sh(
  `git log --since="90 days ago" --name-only --pretty=format: -- apps packages products`,
).split("\n")) if (f) churn.set(f, (churn.get(f) ?? 0) + 1);
const files = sh("git ls-files 'apps/*.ts' 'apps/*.tsx' 'packages/*.ts' 'products/*.ts' 'products/*.tsx'")
  .trim().split("\n").filter((f) => !/\/(node_modules|dist)\//.test(f));
const src = new Map(files.map((f) => [f, fs.readFileSync(f, "utf8")]));
const rows = over.map(([f, lines]) => {
  const base = f.replace(/\.tsx?$/, "").split("/").pop().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`from\\s+["'][^"']*/${base}(\\.js)?["']`);
  let dependents = 0;
  for (const [g, s] of src) if (g !== f && re.test(s)) dependents++;
  const c = churn.get(f) ?? 0;
  return { f, lines, churn: c, dependents, score: Math.round((c * lines / 100) * Math.log2(dependents + 2)) };
}).sort((a, b) => b.score - a.score);
for (const r of rows.slice(0, top)) console.log(r.score, r.lines, r.churn, r.dependents, r.f);
