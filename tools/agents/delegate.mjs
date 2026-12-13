#!/usr/bin/env node
// Development-only router: starts a T3 Code thread on the best available
// model for a task and moves on to the next model when a provider is out of
// usage. It never runs in production and adds no runtime work to the app.
// Rules and examples: docs/agents/MULTI_AGENT.md.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadMainTasks } from "./progress.mjs";
import { overBudget } from "./token-budget.mjs";
import { checkPolicy } from "./limits-policy.mjs";
import { collect, readConfig, saveUsageState } from "./usage-collect.mjs";

// Inside a T3 thread the CLI may be off PATH; T3 exports its location.
const T3_BIN = process.env.T3CODE_CLI_PATH ?? "t3";
const T3_HOME = process.env.T3CODE_HOME ?? join(homedir(), ".t3");
const STATE_FILE =
  process.env.NEXELOQ_AGENT_LIMITS ??
  join(homedir(), ".config", "nexeloq-agents", "limits.json");
const LIMIT_PATTERN =
  /usage limit|rate limit|limit (was )?reached|out of usage|quota|overloaded|too many requests|429/i;
// How long a provider is skipped after a limit error before it is tried again.
// A failed attempt costs no tokens, so a short re-check is cheap.
const COOLDOWN_MS = { claude: 60 * 60 * 1000, codex: 5 * 60 * 60 * 1000 };
// Machine-local order of Codex accounts: the ones listed in
// NEXELOQ_CODEX_FIRST (comma separated) or in config.json "codexFirst" are
// tried before the rest, so the account with a 5-hour window is spent first.
const CONFIG_FILE = join(dirname(STATE_FILE), "config.json");
const START_PROBE_MS = 150 * 1000;

const CLAUDE = (model, effort) => ({
  family: "claude",
  model,
  option: `effort=${effort}`,
});
const CODEX = (effort) => ({
  family: "codex",
  model: "gpt-6.2-sol",
  option: `reasoningEffort=${effort}`,
});

// Candidate order per tier. Codex-first kinds are bulk mechanical work where
// Codex is strong; everything else starts on Claude Sonnet.
const CODEX_FIRST_KINDS = new Set([
  "backend",
  "tests",
  "refactor",
  "migration",
]);
export function routeCandidates({ tier, kind, author, prefer, critical }) {
  // Cost policy (owner, 2026-12-12): cheap models by default; Opus/Fable only
  // for planning/architecture, publication and finance risk (tier "critical"
  // or review with critical=true). docs/agents/MULTI_AGENT.md.
  let list;
  const sonnet = (effort) => CLAUDE("claude-sonnet-5-5", effort);
  if (tier === "quick")
    list = [CLAUDE("claude-haiku-5-5", "low"), CODEX("low"), sonnet("low")];
  else if (tier === "critical")
    list = [
      CLAUDE("claude-fable-5-2", "high"),
      CLAUDE("claude-opus-5-5", "high"),
      CODEX("high"),
      sonnet("high"),
    ];
  else if (tier === "complex")
    list = [CODEX("high"), sonnet("high")];
  else if (tier === "review") {
    // Cross-review: other provider than the author when possible; the Claude
    // reviewer is Sonnet unless the change is critical.
    const claudeReviewer = critical
      ? CLAUDE("claude-opus-5-5", "high")
      : sonnet("medium");
    const codexReviewer = CODEX(critical ? "high" : "medium");
    list =
      author === "claude"
        ? [codexReviewer, claudeReviewer]
        : [claudeReviewer, codexReviewer];
  } else {
    list = CODEX_FIRST_KINDS.has(kind)
      ? [CODEX("medium"), sonnet("medium")]
      : [sonnet("medium"), CODEX("medium")];
  }
  if (prefer)
    list = [
      ...list.filter((c) => c.family === prefer),
      ...list.filter((c) => c.family !== prefer),
    ];
  return list;
}

function readJson(path, fallback) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return fallback;
  }
}

function loadState() {
  return readJson(STATE_FILE, { exhausted: {} });
}

function saveState(state) {
  mkdirSync(dirname(STATE_FILE), { recursive: true });
  writeFileSync(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`, {
    mode: 0o600,
  });
}

// Provider instances come from the local T3 settings, so a second Codex
// account is used automatically when the first one is out of usage.
function providerInstances() {
  const settings = readJson(join(T3_HOME, "userdata", "settings.json"), {});
  const out = { claude: [], codex: [] };
  for (const [id, inst] of Object.entries(settings.providerInstances ?? {})) {
    if (inst.enabled === false) continue;
    if (inst.driver === "claudeAgent") out.claude.push(id);
    if (inst.driver === "codex") out.codex.push(id);
  }
  const first = (
    process.env.NEXELOQ_CODEX_FIRST?.split(",") ??
    readJson(CONFIG_FILE, {}).codexFirst ??
    []
  ).map((id) => id.trim());
  const rank = (id) => (first.includes(id) ? first.indexOf(id) : first.length);
  out.codex.sort((a, b) => rank(a) - rank(b));
  if (out.claude.length === 0) out.claude.push("claudeAgent");
  if (out.codex.length === 0) out.codex.push("codex");
  return out;
}

function isExhausted(state, instance, now = Date.now()) {
  const until = state.exhausted[instance];
  return typeof until === "number" && until > now;
}

function t3(args, input) {
  return spawnSync(T3_BIN, args, {
    encoding: "utf8",
    input,
    maxBuffer: 64 * 1024 * 1024,
  });
}

// The verifier brief lives in docs/agents/MULTI_AGENT.md (single source) between
// markers; `--kind verify` prepends it so the executor verifies on production
// by the acceptance scenario and never edits code.
const BRIEF_FILE = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "docs",
  "agents",
  "MULTI_AGENT.md",
);
export function extractVerifyBrief(markdown) {
  const m = markdown.match(
    /<!-- verify-brief:start -->\n([\s\S]*?)\n<!-- verify-brief:end -->/,
  );
  return m ? m[1].trim() : null;
}
export function withVerifyBrief(
  message,
  kind,
  readDoc = () => readFileSync(BRIEF_FILE, "utf8"),
) {
  if (kind !== "verify") return message;
  const brief = extractVerifyBrief(readDoc());
  if (!brief) throw new Error("Verifier brief not found in MULTI_AGENT.md");
  return `${brief}\n\n---\nЗадача для проверки:\n${message}`;
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// Without --wait the router still watches the start of the run until the
// provider answers: a usage-limit failure arrives within about a minute.
function probeStart(threadId) {
  const deadline = Date.now() + START_PROBE_MS;
  while (Date.now() < deadline) {
    sleep(3000);
    const shown = parseJson(
      t3(["thread", "show", threadId, "--json", "--messages", "3"]).stdout,
    );
    const thread = shown?.thread;
    if (!thread) continue;
    if (thread.status === "failed")
      return { status: "failed", error: shown.error ?? "" };
    // The provider has answered once the first assistant message exists.
    const answered = (shown.messages ?? []).some((m) => m.role !== "user");
    if (thread.status === "completed" || answered)
      return { status: thread.status, error: null };
  }
  return { status: "running", error: null };
}

// Same working order for every executor: plan first, small verified steps.
const GRAPH_SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "graph.mjs");
export const WORKFLOW = `Порядок работы (обязателен):
0. Граф и экономия токенов (владелец требует тратить как можно меньше токенов). До первого grep или чтения
   исходников выполни: node ${GRAPH_SCRIPT} seed   (граф origin/main, ~10 с). Дальше любой вопрос о коде
   начинай с graphify query "<вопрос>" / graphify explain "<символ>" / graphify path "A" "B" /
   graphify affected "<символ>" (какие тесты и модули затронуты); читай только найденные строки, не файлы целиком.
   После правок: graphify update . . Если увидел, что структура кода мешает (файл-гигант, дубль, неясная граница),
   не обходи её: напиши в отчёте координатору, какую перестройку предлагаешь и сколько токенов она сэкономит.
1. Сначала план: какие файлы меняешь, шаги, какие тесты докажут результат. Сверь его с AGENTS.md
   и сценарием приёмки; если задача больше ~300 строк, раздели на PR и делай первый.
2. Реализуй маленькими шагами. После каждого шага получи команды затронутых тестов через
   node ${GRAPH_SCRIPT} tests --diff origin/main и выполни их через node tools/agents/quiet.mjs <команда>.
3. Перед PR: один полный прогон применимых lint/typecheck/тестов через quiet.mjs, регрессионный тест на баг,
   ручная проверка сценария приёмки
   на тестовой базе. Для AI-функций: прогон evals, если они есть. Результаты проверок — в описании PR.
4. Если тестировал на проде: удали созданные тобой тестовые ВП, рекламу и размещения и проверь, что их нет.`;
const REVIEW_GRAPH = `Граф (экономия токенов): сначала node ${GRAPH_SCRIPT} seed, затем graphify query/explain/affected вместо чтения файлов целиком; читай только изменённые строки PR и найденные графом зависимости.`;
const withWorkflow = (message) => `${message}

---
${WORKFLOW}`;

// When the router runs inside a T3 thread, the executor is told to report
// back to that thread, so the coordinator wakes up and hands out the next task.
function withReportBack(message, opts) {
  const coordinator = process.env.T3CODE_THREAD_ID;
  if (!coordinator || opts.noReport) return message;
  const label = opts.title ?? "задача";
  return `${message}

---
Когда задача закончена (PR открыт и ревью пройдено) или ты упёрся в блокер,
сообщи координатору одной командой:
"\${T3CODE_CLI_PATH:-t3}" thread send ${coordinator} "${label}: <готово, ссылка на PR | блокер и что нужно>"

После отправки отчёта пометь свой тред завершённым, чтобы он не висел в списке
владельца: вызови инструмент t3_thread_organize с action "settle" без threadId
(settle применяется в конце хода). Если инструмента нет, пропусти этот шаг.`;
}

// A launch changes what is "in progress": refresh the owner's progress site in
// the background (throttled inside progress.mjs), never blocking or failing the launch.
// Keep the shared code graph at origin/main for executors (throttled inside graph.mjs).
function refreshGraph() {
  try {
    spawn(process.execPath, [GRAPH_SCRIPT, "refresh"], { detached: true, stdio: "ignore" }).unref();
  } catch {}
}

function refreshSite() {
  if (process.env.NEXELOQ_NO_SITE_REFRESH) return;
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    spawn(process.execPath, [join(here, "progress.mjs"), "publish"], { detached: true, stdio: "ignore", cwd: join(here, "..", "..") }).unref();
  } catch {}
}

function attempt(candidate, instance, opts) {
  const args = [
    "thread",
    "start",
    opts.project,
    "-",
    "--provider",
    instance,
    "--model",
    candidate.model,
  ];
  args.push("--option", candidate.option, "--json");
  if (opts.title) args.push("--title", opts.title);
  if (opts.worktree) args.push("--worktree", opts.worktree);
  if (opts.branch) args.push("--branch", opts.branch);
  if (opts.wait) args.push("--wait");
  const base = opts.kind === "review" || opts.tier === "review" ? `${opts.message}

---
${REVIEW_GRAPH}` : withWorkflow(opts.message);
  const res = t3(args, withReportBack(withVerifyBrief(base, opts.kind), opts));
  const out = parseJson(res.stdout) ?? {};
  if (!opts.wait && out.threadId) Object.assign(out, probeStart(out.threadId));
  const error = out.error ?? (res.status !== 0 ? `${res.stderr}`.trim() : null);
  return { ...out, error, exitCode: res.status };
}

function parseArgs(argv) {
  const opts = {
    tier: "standard",
    kind: "",
    project: ".",
    worktree: "origin/main",
    wait: false,
  };
  const rest = [];
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === "--tier") opts.tier = next();
    else if (a === "--kind") opts.kind = next();
    else if (a === "--author") opts.author = next();
    else if (a === "--prefer") opts.prefer = next();
    else if (a === "--title") opts.title = next();
    else if (a === "--branch") opts.branch = next();
    else if (a === "--worktree") opts.worktree = next();
    else if (a === "--here") opts.worktree = null;
    else if (a === "--project") opts.project = next();
    else if (a === "--task-file") opts.message = readFileSync(next(), "utf8");
    else if (a === "--wait") opts.wait = true;
    else if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--no-report") opts.noReport = true;
    else if (a === "--critical") opts.critical = true;
    else rest.push(a);
  }
  if (!opts.message) opts.message = rest.join(" ").trim();
  return opts;
}

// Fresh limit percentages from the local agent logs; a read failure only
// means the percent reserves cannot be checked, never that routing stops.
function currentUsage() {
  let tasks = [];
  try {
    tasks = loadMainTasks();
  } catch (error) {
    console.error(`tasks not read (${error.message}); budget flags skipped`);
  }
  let usage;
  try {
    usage = collect({ tasks, config: readConfig(dirname(STATE_FILE)) });
    saveUsageState(usage, dirname(STATE_FILE));
  } catch (error) {
    console.error(`usage not read (${error.message}); percent reserves not checked`);
    return { accounts: [] };
  }
  for (const flag of overBudget(tasks, usage.perTask))
    console.error(`over budget #${flag.id} ${flag.title}: ${flag.reason}`);
  return usage;
}

function status() {
  const state = loadState();
  const instances = providerInstances();
  const config = readConfig(dirname(STATE_FILE));
  const usage = currentUsage();
  for (const [family, ids] of Object.entries(instances)) {
    for (const id of ids) {
      const until = state.exhausted[id];
      const blocked = checkPolicy({ instance: id, family, config, usage });
      const label = blocked
        ? `not used: ${blocked}`
        : isExhausted(state, id)
        ? `skipped until ${new Date(until).toLocaleString()}`
        : "available";
      console.log(`${family.padEnd(6)} ${id}: ${label}`);
    }
  }
}

function main() {
  const [command, ...argv] = process.argv.slice(2);
  if (command === "status") return status();
  if (command === "reset") {
    const state = loadState();
    state.exhausted = argv[0]
      ? Object.fromEntries(
          Object.entries(state.exhausted).filter(
            ([k]) => !k.startsWith(argv[0]),
          ),
        )
      : {};
    saveState(state);
    return status();
  }
  if (command === "run" && (argv.includes("--help") || argv.includes("-h"))) {
    console.log(
      "delegate.mjs run --tier quick|standard|complex|critical|review [--critical] [--kind backend|tests|refactor|migration|ui] [--author claude|codex] [--prefer claude|codex] --branch <name> --title <title> --task-file <file> [--worktree <ref>|--here] [--wait] [--dry-run] [--no-report]\nRules: docs/agents/MULTI_AGENT.md",
    );
    return;
  }
  if (command !== "run") {
    console.error(
      "Usage: delegate.mjs run|status|reset — see docs/agents/MULTI_AGENT.md",
    );
    process.exit(64);
  }
  const opts = parseArgs(argv);
  if (opts.kind === "verify" && opts.tier !== "standard") {
    console.error("--kind verify always runs on the standard tier.");
    process.exit(64);
  }
  if (!opts.message) {
    console.error("Task text is required (argument or --task-file).");
    process.exit(64);
  }
  if (!existsSync(join(T3_HOME, "userdata"))) {
    console.error(`T3 Code data not found in ${T3_HOME}. Open T3 Code once.`);
    process.exit(69);
  }
  const state = loadState();
  const instances = providerInstances();
  const config = readConfig(dirname(STATE_FILE));
  const usage = currentUsage();
  let attempts = 0;
  for (const candidate of routeCandidates(opts)) {
    for (const instance of instances[candidate.family]) {
      if (isExhausted(state, instance)) continue;
      const blocked = checkPolicy({ instance, family: candidate.family, model: candidate.model, config, usage });
      if (blocked) {
        console.error(`  ${instance} not used: ${blocked}`);
        continue;
      }
      const label = `${instance} ${candidate.model} (${candidate.option})`;
      if (opts.dryRun) {
        console.log(`would start: ${label}`);
        return;
      }
      console.error(`starting on ${label}`);
      refreshGraph();
      // A failed attempt may already have claimed the branch name, so every
      // later attempt gets its own suffix instead of failing on a duplicate.
      attempts += 1;
      const branch =
        opts.branch && attempts > 1
          ? `${opts.branch}-${attempts}`
          : opts.branch;
      const result = attempt(candidate, instance, { ...opts, branch });
      if (result.error && LIMIT_PATTERN.test(result.error)) {
        state.exhausted[instance] = Date.now() + COOLDOWN_MS[candidate.family];
        saveState(state);
        console.error(`  ${instance} is out of usage, trying the next model`);
        continue;
      }
      if (!result.error) refreshSite();
      console.log(
        JSON.stringify(
          { provider: instance, model: candidate.model, ...result },
          null,
          2,
        ),
      );
      process.exit(result.error ? 1 : 0);
    }
  }
  console.error(
    "Every provider is out of usage. Run `delegate.mjs status` for when they come back.",
  );
  process.exit(75);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    execFileSync(T3_BIN, ["--version"], { stdio: "ignore" });
  } catch {
    console.error(
      "The t3 CLI is not on PATH. Open T3 Code and run `t3 install`.",
    );
    process.exit(69);
  }
  main();
}
