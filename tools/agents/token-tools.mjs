#!/usr/bin/env node
// Development-only: measures which token-saving tools pay off (task 77).
// Pure helpers are exported for tests; `measure` prints real numbers from this
// checkout. Verdict table and rules: docs/agents/TOKEN_TOOLS.md.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ADOPT_MIN_SAVING = 20; // percent of tokens a measured tool must remove
export const estimateTokens = (text) => Math.ceil(String(text).length / 4);
export const savingPct = (before, after) => (before > 0 && after < before ? Math.round(((before - after) / before) * 100) : 0);
export const costPerMillion = ({ usd, tokens }) => (tokens > 0 ? Math.round((usd / tokens) * 1e8) / 100 : null);

export function readCap(text, maxLines) {
  const capped = text.split("\n").slice(0, maxLines).join("\n");
  const fullTokens = estimateTokens(text);
  const cappedTokens = estimateTokens(capped);
  return { fullTokens, cappedTokens, savingPct: savingPct(fullTokens, cappedTokens) };
}

// Measured win and not high risk => adopt. No measurement: only a near-free,
// low-risk tool is adopted, and only as a trial that must be re-measured.
export function decide({ savingPct: saving, risk, free = false }) {
  if (risk === "high") return { decision: "reject", reason: "высокий риск потери качества" };
  if (saving == null) return free && risk === "low"
    ? { decision: "adopt-trial", reason: "почти бесплатно, эффект измерить позже" }
    : { decision: "reject", reason: "эффект не доказан" };
  return saving >= ADOPT_MIN_SAVING
    ? { decision: "adopt", reason: `экономия ${saving}% ≥ ${ADOPT_MIN_SAVING}%` }
    : { decision: "reject", reason: `экономия ${saving}% < ${ADOPT_MIN_SAVING}%` };
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const run = (cmd, args) => spawnSync(cmd, args, { cwd: ROOT, encoding: "utf8", maxBuffer: 64e6 });
const both = (r) => `${r.stdout}${r.stderr}`;

function measureCompression() {
  const args = ["--test", "tools/agents/token-budget.test.mjs", "tools/agents/token-tools.test.mjs"];
  const pass = { raw: estimateTokens(both(run("node", args))), quiet: estimateTokens(run("node", ["tools/agents/quiet.mjs", "node", ...args]).stdout) };
  const failing = ["-e", "for(let i=0;i<500;i++)console.log('line '+i+' ok');console.error('Error: boom');process.exit(1)"];
  const fail = { raw: estimateTokens(both(run("node", failing))), quiet: estimateTokens(run("node", ["tools/agents/quiet.mjs", "node", ...failing]).stdout) };
  return { pass: savingPct(pass.raw, pass.quiet), fail: savingPct(fail.raw, fail.quiet) };
}

function measureReadCap(maxLines = 250, top = 5) {
  const files = run("git", ["ls-files", "apps", "packages", "tools"]).stdout.split("\n")
    .filter((f) => /\.(ts|tsx|mjs)$/.test(f) && !/(spec|test|locales)/.test(f));
  const big = files.map((f) => ({ f, size: readFileSync(join(ROOT, f), "utf8") })).sort((a, b) => b.size.length - a.size.length).slice(0, top);
  const rows = big.map(({ f, size }) => ({ f, ...readCap(size, maxLines) }));
  const full = rows.reduce((s, r) => s + r.fullTokens, 0);
  const capped = rows.reduce((s, r) => s + r.cappedTokens, 0);
  return { rows, savingPct: savingPct(full, capped) };
}

function measureGraph() {
  const q = run("graphify", ["query", "how does delegate choose model tier"]);
  const file = readFileSync(join(ROOT, "tools/agents/delegate.mjs"), "utf8");
  return { queryTokens: estimateTokens(both(q)), fileTokens: estimateTokens(file), savingPct: savingPct(estimateTokens(file), estimateTokens(both(q))) };
}

function measureDocs() {
  const files = ["AGENTS.md", "docs/agents/ENGINEERING_RULES.md", "docs/agents/MULTI_AGENT.md", "docs/agents/CODING_STANDARDS.md"];
  return estimateTokens(files.map((f) => readFileSync(join(ROOT, f), "utf8")).join("\n"));
}

function measureModels(ids) {
  const perTask = JSON.parse(run("node", ["tools/agents/progress.mjs", "collect"]).stdout).perTask;
  return ids.map((id) => ({ id, ...perTask[id], perMillion: costPerMillion(perTask[id] ?? {}) }));
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv[2] === "measure") {
  const ids = (process.argv[3] ?? "42,22,43").split(",").map(Number);
  const models = measureModels(ids);
  console.log(JSON.stringify({
    compression: measureCompression(),
    readCap: measureReadCap(),
    graph: measureGraph(),
    docsTokens: measureDocs(),
    tasks: models.map((m) => ({ id: m.id, tokens: m.tokens, usd: m.usd, perMillion: m.perMillion, sessions: m.sessions, models: Object.keys(m.models ?? {}) })),
  }, null, 2));
} else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.error("Usage: node tools/agents/token-tools.mjs measure [taskId,taskId,...]");
  process.exit(2);
}
