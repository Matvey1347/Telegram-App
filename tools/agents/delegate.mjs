#!/usr/bin/env node
// Development-only router: starts a T3 Code thread on the best available
// model for a task and moves on to the next model when a provider is out of
// usage. It never runs in production and adds no runtime work to the app.
// Rules and examples: docs/agents/MULTI_AGENT.md.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { handoffBlock } from "./coordinator-context.mjs";
import { loadMainTasks } from "./progress.mjs";
import { isPublisherCheckout } from "./progress-publisher.mjs";
import { overBudget } from "./token-budget.mjs";
import { checkPolicy, effectiveWeeklyReserve, enabledProviderInstances, GUARD_MAX_AGE_MS, isProtected, liveWeeklyQuota, quotaObservationFresh, START_MARGIN, weeklyPace } from "./limits-policy.mjs";
import { activeRuns, claimAccountSlot, readHeartbeat } from "./quota-guard.mjs";
import { CODEX_READ_SOURCE, isProPlan } from "./codex-quota-read.mjs";
import { collectWithQuotaReads, readConfig, readInstanceQuota, readUsageState, saveUsageState } from "./usage-collect.mjs";

// Inside a T3 thread the CLI may be off PATH; T3 exports its location.
const T3_BIN = process.env.T3CODE_CLI_PATH ?? "t3";
const T3_HOME = process.env.T3CODE_HOME ?? join(homedir(), ".t3");
const STATE_FILE =
  process.env.NEXELOQ_AGENT_LIMITS ??
  join(homedir(), ".config", "nexeloq-agents", "limits.json");
const LIMIT_PATTERN =
  /usage limit|rate limit|limit (was )?reached|out of usage|quota|overloaded|too many requests|429/i;
// T3 refuses a model outside the provider's catalog before it creates a thread,
// so the next candidate can start safely (9981).
const REJECTED_MODEL = /is not advertised by provider/;
// How long a provider is skipped after a limit error before it is tried again.
// A failed attempt costs no tokens, so a short re-check is cheap.
const COOLDOWN_MS = { claude: 60 * 60 * 1000, codex: 5 * 60 * 60 * 1000 };
// Start-up probe timeout; account order is resolved by enabledProviderInstances.
const START_PROBE_MS = 150 * 1000;

const CLAUDE = (model, effort) => ({
  family: "claude",
  model,
  option: `effort=${effort}`,
});
const CODEX = (effort, model = "gpt-6.1-terra") => ({
  family: "codex",
  model,
  option: `reasoningEffort=${effort}`,
});

const ASTRA_INSTANCE = "codex_c9c70ba7-d7aa-47ac-bc81-af2b0333728e";
const TRIAL_STATE = join(dirname(STATE_FILE), "delegate-state.json");

export function routeCandidates({ tier, kind, author, prefer, critical, trial, instance, reading, pace, starts = [], now = new Date(), claudeReview = false }) {
  // Owner 2026-12-25: no Sonnet and no Fable; Claude work runs on Opus, the
  // quick tier on Haiku. docs/agents/MULTI_AGENT.md.
  let list;
  const opus = (effort) => CLAUDE("claude-opus-5-6", effort);
  if (tier === "quick")
    list = [CODEX("low", "gpt-6-luna"), CLAUDE("claude-haiku-5-5", "low"), CODEX("low")];
  else if (tier === "critical")
    // Owner 2026-12-15: Sol is ~44% of spend; it is a last resort here.
    list = [CODEX("high"), opus("high"), CODEX("high", "gpt-6.2-sol")];
  else if (tier === "complex")
    list = [CODEX("high"), opus("high")];
  else if (tier === "review") {
    // Cross-review: other provider than the author when possible; the Claude
    // reviewer is Opus, at high effort when the change is critical.
    const claudeReviewer = opus(critical ? "high" : "medium");
    const codexReviewer = CODEX(critical ? "high" : "medium");
    list =
      author === "claude"
        ? [codexReviewer, claudeReviewer]
        : [claudeReviewer, codexReviewer];
  } else {
    list = [CODEX("medium"), opus("medium")];
  }
  // Owner 2026-12-27 (config.claudeReviewOnly): a fresh Claude thread reviews,
  // also work written by Claude.
  const reviewOnClaude = claudeReview && (tier === "review" || kind === "review");
  if (reviewOnClaude) list = [opus(critical ? "high" : "medium")];
  // Standard always starts with Terra, including dispatcher preference overrides.
  if (prefer && tier !== "standard")
    list = [
      ...list.filter((c) => c.family === prefer),
      ...list.filter((c) => c.family !== prefer),
    ];
  if (pace && (pace.usedPct > pace.targetPct || pace.usedPct > pace.allowedPct + pace.slackPct)) {
    list = [...list.filter(c => c.family === "codex"), ...list.filter(c => c.family === "claude")];
  }
  const age = now.getTime() - Date.parse(reading?.observedAt);
  const today = now.toISOString().slice(0, 10);
  if (trial?.enabled === true && trial.model === "gpt-6.3-astra" &&
      ["low", "medium", "high", "xhigh", "ultra"].includes(trial.effort) &&
      trial.tiers?.includes(tier) && instance === ASTRA_INSTANCE &&
      Number.isInteger(trial.maxStartsPerDay) && trial.maxStartsPerDay > 0 &&
      Number.isFinite(trial.minFreeWeeklyPct) && trial.minFreeWeeklyPct >= 15 &&
      starts.filter((start) => typeof start === "string" && start.startsWith(today)).length < trial.maxStartsPerDay &&
      reading?.quotaSource === CODEX_READ_SOURCE && isProPlan(reading.plan) && !reading.error && !reading.denied &&
      age >= 0 && age <= 60_000 && Number.isFinite(reading.weeklyPct) &&
      reading.weeklyPct <= 100 - trial.minFreeWeeklyPct &&
      (!reading.weeklyResetsAt || Date.parse(reading.weeklyResetsAt) > now.getTime()))
    list.unshift({ ...CODEX(trial.effort, trial.model), trialInstance: instance });
  return reviewOnClaude ? list.filter((c) => c.family === "claude") : list;
}

export function plannedCandidates(opts) {
  if (!opts.plan) return routeCandidates(opts);
  return [CLAUDE("claude-haiku-5-5", "medium")];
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

function providerInstances(config) {
  const settings = readJson(join(T3_HOME, "userdata", "settings.json"), {});
  const first = process.env.NEXELOQ_CODEX_FIRST?.split(",").map((id) => id.trim());
  return enabledProviderInstances(settings, { ...config, codexFirst: first ?? config.codexFirst });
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
   исходников выполни: node ${GRAPH_SCRIPT} seed   (граф origin/main, ~10 с).
   Затем прочитай карту нужного домена graphify-out/maps/<домен>.md (точки входа, сервисы, тесты, Prisma-модели,
   соседи, инварианты, ~100 строк) до поиска. Любой вопрос о коде
   начинай с graphify query "<вопрос>" / graphify explain "<символ>" / graphify path "A" "B" /
   graphify affected "<символ>" (какие тесты и модули затронуты); читай только найденные строки, не файлы целиком.
   После правок: graphify update . . Если увидел, что структура кода мешает (файл-гигант, дубль, неясная граница),
   не обходи её: напиши в отчёте координатору, какую перестройку предлагаешь и сколько токенов она сэкономит.
   Чтение: файл больше ~250 строк читай окном (offset/limit) вокруг найденной графом строки; поиск и сводки по
   многим файлам отдавай \`delegate.mjs run --tier quick\` (Haiku). После полезного или тупикового запроса:
   graphify save-result --question "..." --answer "..." --outcome useful|dead_end (docs/agents/TOKEN_TOOLS.md).
1. Сначала план: какие файлы меняешь, шаги, какие тесты докажут результат. Сверь его с AGENTS.md
   и сценарием приёмки; если задача больше ~300 строк, раздели на PR и делай первый.
2. Реализуй по скиллу tdd (.claude/skills/tdd, Codex: .codex/skills/tdd): на согласованном в плане шве
   сначала падающий тест, затем код, затем рефактор; маленькими шагами.
   Точки тестов (швы) согласованы заранее: выбирай сам, подтверждения не спрашивай, ход на этом не заканчивай.
   После каждого шага получи команды затронутых тестов через
   node ${GRAPH_SCRIPT} tests --diff origin/main и выполни их через node tools/agents/quiet.mjs <команда>.
3. Перед PR: один полный прогон применимых lint/typecheck/тестов через quiet.mjs, регрессионный тест на баг,
   ручная проверка сценария приёмки
   на тестовой базе. Для AI-функций: прогон evals, если они есть. Результаты проверок — в описании PR.
3а. Видимая владельцу правка (UI, отчёты, поведение AI-постинга): сразу после пуша ветки выполни
   pnpm dev:ai-posting:preview -- <ветка или номер PR>   (вливает в локальное превью, стек перезагружается сам),
   и напиши в отчёте «видно на http://localhost:3310». Не жди ответа владельца: CI, ревью и мердж идут параллельно.
   Конфликт: влей свежий origin/main в ветку и повтори. Если команда пишет, что стек идёт не из превью, это не блокер.
4. Если тестировал на проде: удали созданные тобой тестовые ВП, рекламу и размещения и проверь, что их нет.
5. Ревью: один запуск delegate.mjs run --tier review --author <твой провайдер>, не больше 2 раундов на PR; при недоступности Codex Claude проверяет свои изменения.
   После второго раунда: CI зелёный и нет жёстких нарушений -> мерж; иначе status: blocked в файле задачи с причиной.`;
const REVIEW_GRAPH = `Ревью по скиллу code-review (.claude/skills/code-review, Codex: .codex/skills/code-review), две оси отдельно:
Standards = docs/agents/CODING_STANDARDS.md (жёсткие нарушения отдельно от суждений), Spec = файл задачи tasks/<номер>-*.md.
Это раунд 1 или 2 из максимум 2: в отчёте только жёсткие нарушения как блокеры, суждения не блокируют мерж.
Граф (экономия токенов): сначала node ${GRAPH_SCRIPT} seed, затем graphify query/explain/affected вместо чтения файлов целиком; читай только изменённые строки PR и найденные графом зависимости.`;
const withWorkflow = (message, planned = false) => `${message}

---
${planned ? WORKFLOW.replace("1. Сначала план: какие файлы меняешь, шаги, какие тесты докажут результат. Сверь его с AGENTS.md", "1. Используй приложенный план и указанный в нём узкий список файлов. Сверь его с AGENTS.md") : WORKFLOW}`;

// Every executor settles its own thread, also one started by the dispatcher, which
// has no coordinator thread to report to (Issue 150).
const SETTLE_OWN = `Последнее действие, когда работа закончена или остановлена блокером, после отчёта: пометь свой тред
завершённым, чтобы он не висел в списке владельца: вызови инструмент t3_thread_organize с action "settle" без threadId
(settle применяется в конце хода). Блокер сначала запиши комментарием в Issue или PR, иначе его никто не увидит. Пока ждёшь CI, ревью или мержа и продолжишь в этом треде, не вызывай.
Если инструмента нет, пропусти этот шаг.`;

// When the router runs inside a T3 thread, the executor is told to report
// back to that thread, so the coordinator wakes up and hands out the next task.
function withReportBack(message, opts) {
  const coordinator = process.env.T3CODE_THREAD_ID;
  if (!coordinator || opts.noReport) return `${message}\n\n---\n${SETTLE_OWN}`;
  const label = opts.title ?? "задача";
  return `${message}

---
Когда задача закончена (PR открыт и ревью пройдено) или ты упёрся в блокер,
сообщи координатору одной командой:
"\${T3CODE_CLI_PATH:-t3}" thread send ${coordinator} "${label}: <готово, ссылка на PR | блокер и что нужно>"

${SETTLE_OWN}`;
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
  if (process.env.NEXELOQ_NO_SITE_REFRESH || !isPublisherCheckout(join(dirname(fileURLToPath(import.meta.url)), "..", ".."))) return;
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    spawn(process.execPath, [join(here, "progress.mjs"), "publish"], { detached: true, stdio: "ignore", cwd: join(here, "..", "..") }).unref();
  } catch {}
}

export function candidateOptions(candidate, instance, config) {
  const options = [candidate.option];
  if (candidate.family === "codex" && Array.isArray(config.codexDefaultServiceTierModels?.[instance]) &&
      config.codexDefaultServiceTierModels[instance].includes(candidate.model)) options.push("serviceTier=default");
  return options;
}

export function attempt(candidate, instance, opts, config, run = t3) {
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
  for (const option of candidateOptions(candidate, instance, config)) args.push("--option", option);
  args.push("--json");
  if (opts.title || candidate.trialInstance) args.push("--title", candidate.trialInstance ? `${opts.title ?? "Agent"} [${candidate.model}]` : opts.title);
  if (opts.worktree) args.push("--worktree", opts.worktree);
  if (opts.branch) args.push("--branch", opts.branch);
  if (opts.wait) args.push("--wait");
  const task = opts.plan ? `${opts.message}\n\n---\nЕдиный план (используй его как источник; не составляй новый план и не перечитывай исследованное без причины):\n${opts.plan}` : opts.message;
  const base = opts.kind === "review" || opts.tier === "review" ? `${task}

---
${REVIEW_GRAPH}` : withWorkflow(task, Boolean(opts.plan));
  const res = run(args, withReportBack(withVerifyBrief(base, opts.kind), opts));
  const out = parseJson(res.stdout) ?? {};
  if (!opts.wait && out.threadId) Object.assign(out, probeStart(out.threadId));
  const error = out.error ?? (res.status !== 0 ? `${res.stderr}`.trim() : null);
  return { ...out, error, exitCode: res.status };
}

export function parseArgs(argv) {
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
    else if (a === "--plan") {
      const path = next();
      if (!path || path.startsWith("--")) throw new Error("--plan requires a file");
      opts.plan = readFileSync(path, "utf8").trim();
      if (!opts.plan) throw new Error("--plan file is empty");
    }
    else if (a === "--usage-base") opts.usageBase = JSON.parse(readFileSync(next(), "utf8"));
    else if (a === "--wait") opts.wait = true;
    else if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--no-report") opts.noReport = true;
    else if (a === "--critical") opts.critical = true;
    else rest.push(a);
  }
  if (!opts.message) opts.message = rest.join(" ").trim();
  return opts;
}

// If collection fails, keep the last observations for established accounts.
// With `base` (one spend read per dispatcher pass) only the limits are read
// again; the dispatcher prints the budget warnings itself.
async function currentUsage(config, base) {
  return { ...(await collectedUsage(config, base)), quotaGuard: readHeartbeat(dirname(STATE_FILE)) };
}

// Hold the account slot from a fresh live check until T3 knows the thread. The reading
// collected with the spend is too old for it by the time the logs are read.
async function admit(instance, candidate, config, usage) {
  const accountId = config.codexInstanceAccounts?.[instance];
  if (candidate.family !== "codex") {
    const blocked = checkPolicy({ instance, family: candidate.family, model: candidate.model, config, usage });
    return blocked ? { blocked } : { release: () => {} };
  }
  if (!accountId) return { blocked: "профиль не сопоставлен с аккаунтом" };
  const release = claimAccountSlot(dirname(STATE_FILE), accountId);
  if (!release) return { blocked: "аккаунт сейчас занимает другой запуск" };
  const refuse = (blocked) => { release(); return { blocked }; };
  try {
    const instances = Object.entries(config.codexInstanceAccounts ?? {}).filter(([, a]) => a === accountId).map(([i]) => i);
    const configuredMax = config.accounts?.[accountId]?.maxRuns;
    const maxRuns = !instances.some(i => isProtected(i, accountId, config)) && Number.isSafeInteger(configuredMax) && configuredMax > 0 ? configuredMax : 1;
    if (activeRuns(T3_HOME).filter((run) => instances.includes(run.instance)).length >= maxRuns)
      return refuse("на аккаунте уже идёт прогон");
  } catch {
    return refuse("список идущих прогонов не читается");
  }
  const reading = await readInstanceQuota(instance, { config, t3Home: T3_HOME });
  if (!isProtected(instance, accountId, config)) {
    const now = new Date();
    const guard = readHeartbeat(dirname(STATE_FILE));
    if (guard?.canInterrupt !== true || !(now.getTime() - Date.parse(guard.at) <= GUARD_MAX_AGE_MS)) return refuse("сторож квот не работает");
    if (!liveWeeklyQuota(reading, now)) return refuse("нет свежего живого чтения недельной квоты");
    const reserve = effectiveWeeklyReserve({ family: "codex", instance, policy: config.accounts?.[accountId], config, plan: reading.plan });
    if (reserve === 0 ? reading.weeklyPct >= 100 : reading.weeklyPct > 100 - reserve - START_MARGIN.weeklyPct) return refuse("недельный резерв близко");
  }
  const blocked = checkPolicy({ instance, family: "codex", model: candidate.model, config,
    usage: { ...usage, accounts: [...(usage.accounts ?? []).filter(a => a.id !== accountId), { ...reading, id: accountId }],
      codexQuotaReads: { [instance]: reading }, quotaGuard: readHeartbeat(dirname(STATE_FILE)) } });
  return blocked ? refuse(blocked) : { release };
}

async function collectedUsage(config, base) {
  let tasks = [];
  try {
    if (!base) tasks = loadMainTasks();
  } catch (error) {
    console.error(`tasks not read (${error.message}); budget flags skipped`);
  }
  let usage;
  try {
    usage = await collectWithQuotaReads({ tasks, config, t3Home: T3_HOME, base });
    saveUsageState(usage, dirname(STATE_FILE));
  } catch {
    console.error("Quota collection failed; using last saved account observations");
    return { accounts: readUsageState(join(dirname(STATE_FILE), "usage-state.json"))?.accounts ?? [] };
  }
  for (const flag of overBudget(tasks, usage.perTask))
    console.error(`over budget #${flag.id} ${flag.title}: ${flag.reason}`);
  return usage;
}

async function status() {
  const state = loadState();
  const config = readConfig(dirname(STATE_FILE));
  const instances = providerInstances(config);
  const usage = await currentUsage(config);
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

async function main() {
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
      "delegate.mjs run --tier quick|standard|complex|critical|review [--critical] [--kind backend|tests|refactor|migration|ui] [--author claude|codex] [--prefer claude|codex] --branch <name> --title <title> --task-file <file> [--plan <file>] [--worktree <ref>|--here] [--usage-base <file>] [--wait] [--dry-run] [--no-report]\nRules: docs/agents/MULTI_AGENT.md",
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
  if (opts.plan && (opts.tier === "review" || opts.kind === "review" || opts.kind === "verify" || opts.critical || opts.tier === "critical" || opts.prefer === "codex")) {
    console.error("--plan is for non-critical implementation on Haiku only.");
    process.exit(64);
  }
  if (opts.kind === "verify" && opts.tier !== "standard") {
    console.error("--kind verify always runs on the standard tier.");
    process.exit(64);
  }
  if (!opts.message) {
    console.error("Task text is required (argument or --task-file).");
    process.exit(64);
  }
  // An oversized coordinator thread hands off instead of starting executors (#119).
  const handoff = opts.dryRun ? null : handoffBlock({ tier: opts.tier });
  if (handoff) {
    console.error(handoff);
    process.exit(77);
  }
  if (!existsSync(join(T3_HOME, "userdata"))) {
    console.error(`T3 Code data not found in ${T3_HOME}. Open T3 Code once.`);
    process.exit(69);
  }
  const state = loadState();
  const config = readConfig(dirname(STATE_FILE));
  const instances = providerInstances(config);
  const usage = await currentUsage(config, opts.usageBase);
  const trial = config.astraTrial;
  const trialState = readJson(TRIAL_STATE, {});
  const pace = weeklyPace(config.accounts?.claude?.pace, usage.accounts?.find(a => a.id === "claude"));
  const paceBlocked = pace && (pace.usedPct > pace.targetPct || pace.usedPct > pace.allowedPct + pace.slackPct);
  if (paceBlocked)
    console.error(`  Claude: недельный темп ${pace.usedPct}% выше допустимых ${pace.allowedPct.toFixed(1)}% (цель ${pace.targetPct}%)`);
  const routing = { ...opts, pace, trial, claudeReview: config.claudeReviewOnly === true, instance: ASTRA_INSTANCE, reading: usage.codexQuotaReads?.[ASTRA_INSTANCE], starts: trialState.starts ?? [] };
  let attempts = 0;
  let rejected = null;
  let startFailure = null;
  for (const candidate of plannedCandidates(routing)) {
    for (const instance of instances[candidate.family]) {
      if (candidate.trialInstance && candidate.trialInstance !== instance) continue;
      if (isExhausted(state, instance)) continue;
      const slot = await admit(instance, candidate, config, usage);
      if (slot.blocked) {
        console.error(`  ${instance} not used: ${slot.blocked}`);
        continue;
      }
      const account = usage.accounts?.find((a) => a.id === (candidate.family === "claude" ? "claude" : config.codexInstanceAccounts?.[instance]));
      if (!quotaObservationFresh(account, "weekly")) console.error(`  ${instance}: weekly quota unknown; provider will check availability`);
      const label = `${instance} ${candidate.model} (${candidate.option})`;
      if (opts.dryRun) {
        slot.release();
        console.log(`would start: ${label}`);
        return;
      }
      console.error(`starting on ${label}`);
      refreshGraph();
      // A failed attempt may already have claimed the branch name, so every
      // later attempt gets its own suffix instead of failing on a duplicate.
      if (!providerInstances(config)[candidate.family].includes(instance) ||
          (!isProtected(instance, config.codexInstanceAccounts?.[instance], config) &&
            checkPolicy({ instance, family: candidate.family, model: candidate.model, config,
              usage: config.codexQuotaBindings?.[instance] ? await currentUsage(config, opts.usageBase) : usage }))) {
        slot.release();
        continue;
      }
      if (candidate.trialInstance) {
        const live = await currentUsage(config, opts.usageBase);
        const lock = `${TRIAL_STATE}.lock`;
        try {
          mkdirSync(dirname(TRIAL_STATE), { recursive: true });
          mkdirSync(lock);
        } catch { slot.release(); continue; }
        try {
          const latest = readJson(TRIAL_STATE, {});
          const now = new Date();
          const starts = Array.isArray(latest.starts) ? latest.starts : [];
          const allowed = routeCandidates({ ...routing, now, starts, reading: live.codexQuotaReads?.[instance] })[0]?.trialInstance;
          if (!allowed) { slot.release(); continue; }
          writeFileSync(TRIAL_STATE, `${JSON.stringify({ ...latest, starts: [...starts.filter((s) => typeof s === "string" && s.startsWith(now.toISOString().slice(0, 10))), now.toISOString()] }, null, 2)}\n`, { mode: 0o600 });
        } finally { rmSync(lock, { recursive: true, force: true }); }
      }
      attempts += 1;
      const branch =
        opts.branch && attempts > 1
          ? `${opts.branch}-${attempts}`
          : opts.branch;
      let result;
      try {
        result = attempt(candidate, instance, { ...opts, branch }, config);
      } finally {
        slot.release();
      }
      if (result.error && LIMIT_PATTERN.test(result.error)) {
        state.exhausted[instance] = Date.now() + COOLDOWN_MS[candidate.family];
        saveState(state);
        console.error(`  ${instance} is out of usage, trying the next model`);
        continue;
      }
      if (result.error && !result.threadId && REJECTED_MODEL.test(result.error)) {
        rejected = { provider: instance, model: candidate.model, ...result };
        console.error(`  ${instance} does not offer ${candidate.model}, trying the next model`);
        continue;
      }
      if (result.error && !result.threadId) {
        startFailure = { provider: instance, model: candidate.model, ...result };
        console.error(`  ${instance} did not start, trying the next model`);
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
  // A model name T3 does not know is a routing bug, not a limit: name it.
  if (startFailure || rejected) {
    console.log(JSON.stringify(startFailure ?? rejected, null, 2));
    process.exit(1);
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
  await main();
}
