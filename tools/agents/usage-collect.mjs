#!/usr/bin/env node
// Development-only: reads subscription-limit percentages and per-task token
// spend from the local agent logs on the owner's Mac. Nothing here runs in
// production or calls a network API; it only reads files the agents already
// write. Rules: docs/agents/PROGRESS_AND_USAGE.md, section 3.
//
// Sources (read-only):
// - T3 provider logs (~/.t3/userdata/logs/provider/events*.log): Claude
//   `rate_limit_event` (5-hour and 7-day utilisation) and Codex
//   `account/rateLimits/updated` per T3 provider instance.
// - Codex sessions (~/.codex/sessions/**.jsonl): `rate_limits` and token
//   counts per ChatGPT account (creator_account_id) and working directory.
// - Claude Code transcripts (~/.claude/projects/*/*.jsonl): token usage per
//   working directory.
// A working directory under ~/.t3/worktrees/<repo>/<branch>-<hash> names the
// branch, and the branch names the task (r<id>-..., review-r<id>..., rv-o<PR>).
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { createHash } from "node:crypto";
import { readCodexQuota } from "./codex-quota-read.mjs";
import { currentWeeklyReading, effectiveWeeklyReserve, isProtected, ownerReserveFor, quotaWindowCurrent } from "./limits-policy.mjs";
import { longContextTokens, normalizeModel, priceUsd, priceStatus } from "./pricing.mjs";
import { readT3Period, reconcileDaily } from "./usage-reconcile.mjs";
import { quarantineDailyLedger, readDailyLedger, saveDailyLedger } from "./usage-ledger.mjs";

const HOME = homedir();
export const STATE_DIR = process.env.NEXELOQ_AGENT_STATE ?? join(HOME, ".config", "nexeloq-agents");
export const USAGE_FILE = join(STATE_DIR, "usage-state.json");
const HISTORY_FILE = join(STATE_DIR, "usage-history.jsonl");
const WEEK_MS = 7 * 24 * 3600 * 1000;
const RECENT_DAYS = 7;

// Relative cost of a token kind, close to list-price ratios. Only the ratio
// matters: spend is converted to percent of the observed weekly window.
const WEIGHTS = {
  claude: { input: 1, cacheWrite: 1.25, cacheRead: 0.1, output: 5 },
  codex: { input: 1, cacheRead: 0.1, output: 8 },
};

export function readConfig(dir = STATE_DIR) {
  try {
    return JSON.parse(readFileSync(join(dir, "config.json"), "utf8"));
  } catch {
    return {};
  }
}

function* jsonLines(file) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return;
  }
  for (const line of text.split("\n")) {
    const i = line.indexOf("{");
    if (i < 0) continue;
    try {
      yield { prefix: line.slice(0, i), value: JSON.parse(line.slice(i)) };
    } catch {}
  }
}

function walk(dir, test, out = [], depth = 0) {
  let entries = [];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory() && depth < 6) walk(p, test, out, depth + 1);
    else if (e.isFile() && test(p)) out.push(p);
  }
  return out;
}

const isRecentFile = (sinceMs) => (p) => {
  try {
    return statSync(p).mtimeMs >= sinceMs;
  } catch {
    return false;
  }
};

const dayFormatters = new Map();
const calendarDay = (timestamp, timeZone) => {
  const parsed = new Date(timestamp);
  if (!Number.isFinite(parsed.getTime())) return null;
  try {
    if (!dayFormatters.has(timeZone)) dayFormatters.set(timeZone, new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }));
    return dayFormatters.get(timeZone).format(parsed);
  }
  catch { return parsed.toISOString().slice(0, 10); }
};

const pct = (x) => Number.isFinite(x) && x >= 0 ? x : undefined;
const secToIso = (s) => Number.isFinite(s) && s > 0 && s < 8.64e12
  ? new Date(s * 1000).toISOString() : undefined;
const utilizationPct = (window) => {
  const value = pct(window?.utilization);
  return value === undefined ? undefined : value * 100;
};
const newer = (at, prior) => Number.isFinite(Date.parse(at)) &&
  (!prior || Date.parse(at) > Date.parse(prior));

// Latest limit reading per Claude account and per Codex T3 instance.
export function limitsFromT3Logs(logDir) {
  const claude = {};
  const codexByInstance = {};
  for (const file of walk(logDir, (p) => /events.*\.log(\.\d+)?$/.test(p))) {
    for (const { prefix, value } of jsonLines(file)) {
      const at = /\[([^\]]+)\]/.exec(prefix)?.[1] ?? "";
      const event = value.event?.payload;
      if (event?.type === "rate_limit_event") {
        const info = event.rate_limit_info;
        const w = info?.unifiedWindows;
        if (!w || !newer(at, claude.observedAt)) continue;
        const fable = Object.entries(w).find(([key]) => /fable/i.test(key))?.[1];
        const fiveHourPct = utilizationPct(w.five_hour);
        const weeklyPct = utilizationPct(w.seven_day);
        const fableWeeklyPct = utilizationPct(fable);
        if ([fiveHourPct, weeklyPct, fableWeeklyPct].every((usage) => usage === undefined)) continue;
        Object.assign(claude, {
          observedAt: at,
          quotaSource: "claude-rate-limit-event",
          fiveHourPct,
          fiveHourResetsAt: secToIso(w.five_hour?.resetsAt),
          weeklyPct,
          weeklyResetsAt: secToIso(w.seven_day?.resetsAt),
          fableWeeklyPct,
          fableWeeklyResetsAt: secToIso(fable?.resetsAt),
          status: info.status,
        });
      } else if (event?.method === "account/rateLimits/updated") {
        const rl = event.params?.rateLimits;
        const inst = /provider-instance:([^:"]+)/.exec(value.providerSessionId ?? "")?.[1];
        if (!inst || !isSubscriptionLimit(rl?.limitId) || !newer(at, codexByInstance[inst]?.observedAt)) continue;
        const windows = codexWindows(rl?.primary, rl?.secondary, "usedPercent", "windowDurationMins", "resetsAt");
        if (!Object.keys(windows).length) continue;
        codexByInstance[inst] = {
          observedAt: at,
          quotaSource: "codex-t3-rate-limit-event",
          plan: rl.planType ?? undefined,
          ...windows,
        };
      }
    }
  }
  return { claude, codexByInstance };
}

const isSubscriptionLimit = (id) => id == null || id === "codex";

// Codex reports two windows; the 300-minute one is the 5-hour limit and the
// 10080-minute one is the week. A plan without a 5-hour window reports only
// the weekly one as `primary`.
function codexWindows(primary, secondary, usedKey, minsKey, resetKey) {
  const out = {};
  for (const w of [primary, secondary]) {
    if (!w) continue;
    const mins = w[minsKey];
    const target = { 300: "fiveHour", 10080: "weekly" }[mins];
    const used = pct(w[usedKey]);
    if (!target || used === undefined) continue;
    out[`${target}Pct`] = used;
    out[`${target}ResetsAt`] = secToIso(w[resetKey]);
  }
  return out;
}

// Per ChatGPT account: latest limits and token spend per working directory.
export function codexSessions(sessionDir, sinceMs, { match = () => true, recentSince = sinceMs, timeZone = "UTC" } = {}) {
  const accounts = {};
  const spend = [];
  for (const file of walk(sessionDir, (p) => p.endsWith(".jsonl") && match(p) && isRecentFile(sinceMs)(p))) {
    let account = null;
    let cwd = null;
    let total = null;
    let first = null;
    let last = null;
    let context = null;
    let contextAt = null;
    let start = null; // the first request of the session, 0 when unknown, as in claudeSessions
    let model = null;
    let prompt = "";
    let priority = false;
    let usd = 0;
    let recentUsd = 0;
    let lastPricedTotal = -1;
    const daily = new Map();
    const counted = { input: 0, cacheRead: 0, output: 0 };
    const priced = { input: 0, cacheRead: 0, output: 0 };
    for (const { value: j } of jsonLines(file)) {
      const p = j.payload ?? {};
      if (j.type === "turn_context" && p.model) model = p.model;
      if (j.type === "event_msg" && p.type === "thread_settings_applied" && p.thread_settings) {
        model = p.thread_settings.model ?? model;
        priority = p.thread_settings.service_tier === "priority";
      }
      if (j.type === "session_meta") {
        account = p.creator_account_id ?? null;
        cwd = p.cwd ?? null;
        first = p.timestamp ?? j.timestamp ?? null;
      }
      if (j.timestamp) last = j.timestamp;
      if (!prompt && j.type === "response_item" && p.type === "message" && p.role === "user") {
        const text = firstText(p.content).trim();
        if (text && !/^(# AGENTS\.md|<)/.test(text)) prompt = text.slice(0, 2500);
      }
      const usage = p.info?.total_token_usage;
      if (usage) total = usage;
      // Price each request: long-context and priority (fast) tiers cost more
      // than the flat rate on the session's final totals. A repeated token_count
      // event (same running total) is not a new request.
      const turn = p.info?.last_token_usage;
      // A running total above the request means earlier requests are not in the log.
      if (usage) start ??= turn?.input_tokens === usage.input_tokens ? turn.input_tokens : 0;
      if (Number.isFinite(turn?.input_tokens) && newer(j.timestamp, contextAt)) {
        context = turn.input_tokens;
        contextAt = j.timestamp;
      }
      if (turn && Number.isFinite(usage?.total_tokens) && usage.total_tokens > lastPricedTotal) {
        const cacheRead = turn.cached_input_tokens ?? 0;
        const input = Math.max(0, (turn.input_tokens ?? 0) - cacheRead);
        const output = turn.output_tokens ?? 0;
        const cost = priceUsd(model, { input, cacheRead, output }, {
          longContext: input + cacheRead > longContextTokens(model), priority,
        });
        counted.input += input; counted.cacheRead += cacheRead; counted.output += output;
        const day = calendarDay(j.timestamp, timeZone);
        if (day && Date.parse(j.timestamp) >= sinceMs) {
          const name = normalizeModel(model), key = `${day}\0${name}\0${usage.total_tokens}`;
          const row = daily.get(key) ?? { day, at: j.timestamp, eventKey: usage.total_tokens, model: name, tokens: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, usd: 0, priceStatus: priceStatus(name) };
          row.input += input; row.cacheRead += cacheRead; row.output += output;
          row.tokens += input + cacheRead + output; row.usd += cost;
          daily.set(key, row);
        }
        if (cost > 0) {
          usd += cost;
          if (Date.parse(j.timestamp) >= recentSince) recentUsd += cost;
          priced.input += input;
          priced.cacheRead += cacheRead;
          priced.output += output;
        }
        lastPricedTotal = usage.total_tokens;
      }
      const rl = p.rate_limits;
      if (rl && account && isSubscriptionLimit(rl.limit_id) && newer(j.timestamp, accounts[account]?.observedAt)) {
        const windows = codexWindows(rl.primary, rl.secondary, "used_percent", "window_minutes", "resets_at");
        if (!Object.keys(windows).length) continue;
        accounts[account] = {
          id: account,
          observedAt: j.timestamp,
          quotaSource: "codex-session-rate-limit",
          plan: rl.plan_type ?? undefined,
          ...windows,
        };
      }
    }
    if (total) {
      const cached = total.cached_input_tokens ?? 0;
      const input = Math.max(0, (total.input_tokens ?? 0) - cached);
      const output = total.output_tokens ?? 0;
      const day = calendarDay(first, timeZone);
      const endDay = calendarDay(last, timeZone);
      if (endDay) {
        const remaining = { input: input - counted.input, cacheRead: cached - counted.cacheRead, output: output - counted.output };
        if (Object.values(remaining).every((value) => value >= 0) && Object.values(remaining).some((value) => value > 0)) {
          const knownDay = day && day === endDay && Date.parse(first) >= sinceMs;
          const name = normalizeModel(model), key = `${knownDay ? day : "undated"}\0${name}`;
          const row = daily.get(key) ?? { day: knownDay ? day : null, fromAt: first, toAt: last, ...(knownDay ? {} : { kind: "undated", fromDay: day, toDay: endDay }), model: name, tokens: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, usd: 0, priceStatus: priceStatus(name) };
          for (const [part, value] of Object.entries(remaining)) row[part] += value;
          row.tokens += Object.values(remaining).reduce((sum, value) => sum + value, 0);
          row.usd += priceUsd(name, remaining, { priority });
          daily.set(key, row);
        }
      }
      // Logs may omit individual requests. Estimate only the uncovered tokens;
      // their per-request context lengths cannot be recovered from session totals.
      const cost = priced.input <= input && priced.cacheRead <= cached && priced.output <= output
        ? usd + priceUsd(model, { input: input - priced.input, cacheRead: cached - priced.cacheRead, output: output - priced.output }, { priority })
        : priceUsd(model, { input, cacheRead: cached, output }, { priority });
      const w = WEIGHTS.codex;
      spend.push({
        provider: "codex",
        session: basename(file, ".jsonl").slice(-36), // rollout-<time>-<uuid>
        account,
        cwd,
        prompt,
        model: normalizeModel(model),
        usd: cost,
        // Requests missing from the log are recent only when the whole session is.
        recentUsd: Date.parse(first) >= recentSince ? cost : recentUsd,
        at: last ?? first,
        context,
        contextAt,
        start,
        tokens: input + cached + (total.output_tokens ?? 0),
        inputTokens: input + cached,
        outputTokens: total.output_tokens ?? 0,
        weighted: input * w.input + cached * w.cacheRead + (total.output_tokens ?? 0) * w.output,
        daily: [...daily.values()],
      });
    }
  }
  return { accounts, spend };
}

const firstText = (c) => typeof c === "string" ? c : Array.isArray(c) ? c.map((x) => x?.text ?? "").join(" ") : "";

// Claude Code writes this when the connector tools finish loading.
const TOOL_LIST = "deferred_tools_delta";
export function claudeSessions(projectsDir, sinceMs, { match = () => true, recentSince = sinceMs, timeZone = "UTC" } = {}) {
  const spend = [];
  const seenAcrossFiles = new Set();
  const w = WEIGHTS.claude;
  for (const file of walk(projectsDir, (p) => p.endsWith(".jsonl") && match(p) && isRecentFile(sinceMs)(p))) {
    const seen = new Set();
    let cwd = null;
    let prompt = "";
    const byModel = new Map();
    const daily = [];
    let messageIndex = 0;
    let latestModel = null;
    let latestAt = null;
    // The size of the first request in the file, or of the second one when the list
    // of connector tools arrived between them: it adds about 32k to every thread
    // before any work (#10000). A compaction or a resume goes on in the same file, so
    // this stays the session's real start. 0 when the request it is taken from has no
    // usage: another one must not stand in for it.
    let start = null;
    let firstId = null;
    let toolsArrived = false;
    let started = false;
    for (const { value: j } of jsonLines(file)) {
      if (j.cwd) cwd = j.cwd;
      if (!prompt && j.type === "user") prompt = firstText(j.message?.content).slice(0, 2500);
      const u = j.message?.usage;
      // Read before the date filter: a long session starts outside the period.
      if (!started && start !== null && j.type === "attachment" && j.attachment?.type === TOOL_LIST) toolsArrived = true;
      if (!started && j.type === "assistant" && j.message?.model !== "<synthetic>") {
        const size = (u?.input_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0) + (u?.cache_read_input_tokens ?? 0);
        const request = j.message?.id ?? j.uuid;
        if (start === null) [start, firstId] = [size, request];
        else if (request !== firstId) {
          started = true;
          if (toolsArrived) start = size;
        }
      }
      if (j.type !== "assistant" || !u) continue;
      const id = j.message.id ?? j.uuid;
      messageIndex++;
      const requestKey = id ?? null;
      if (requestKey && (seen.has(requestKey) || seenAcrossFiles.has(requestKey))) continue;
      if (requestKey) { seen.add(requestKey); seenAcrossFiles.add(requestKey); }
      if (j.timestamp && Date.parse(j.timestamp) < sinceMs) continue;
      const model = normalizeModel(j.message.model);
      if (model === "<synthetic>") continue;
      if (newer(j.timestamp, latestAt)) {
        latestAt = j.timestamp;
        latestModel = model;
      }
      const parts = {
        input: u.input_tokens ?? 0,
        cacheWrite: u.cache_creation_input_tokens ?? 0,
        cacheRead: u.cache_read_input_tokens ?? 0,
        output: u.output_tokens ?? 0,
      };
      const requestInput = parts.input + parts.cacheWrite + parts.cacheRead;
      const row = byModel.get(model) ?? { at: null, tokens: 0, inputTokens: 0, outputTokens: 0, weighted: 0, usd: 0, recentUsd: 0 };
      if (newer(j.timestamp, row.at)) {
        row.at = j.timestamp;
        row.context = requestInput;
      }
      row.tokens += requestInput + parts.output;
      row.inputTokens += requestInput;
      row.outputTokens += parts.output;
      row.weighted += Object.entries(parts).reduce((sum, [k, v]) => sum + v * w[k], 0);
      const cacheWrite1h = Math.min(parts.cacheWrite, u.cache_creation?.ephemeral_1h_input_tokens ?? 0);
      const cost = priceUsd(model, { ...parts, cacheWrite1h }, { longContext: requestInput > longContextTokens(model) });
      const day = calendarDay(j.timestamp, timeZone);
      if (day) {
        const identity = createHash("sha256").update(id ? `claude:${id}` : `unidentified:${file}:${messageIndex}`).digest("hex");
        daily.push({ day, at: j.timestamp, model, ...parts, tokens: Object.values(parts).reduce((sum, value) => sum + value, 0), usd: cost, priceStatus: priceStatus(model), identity, identityUncertain: !id });
      }
      row.usd += cost;
      if (Date.parse(j.timestamp) >= recentSince) row.recentUsd += cost;
      byModel.set(model, row);
    }
    for (const [model, r] of byModel)
      if (r.tokens) spend.push({ provider: "claude", session: createHash("sha256").update(file).digest("hex"), account: "claude", cwd, prompt, model, start, ...r, daily: daily.filter((entry) => entry.model === model), latestContext: model === latestModel });
  }
  return spend;
}

// Task attribution from the branch encoded in the worktree folder name.
// Sub-task branches such as rv-r100o (review of R10.0) carry extra digits, so
// the longest prefix that is a known task id wins.
export function classifyCwd(cwd, { prToTask = {}, taskIds = null, repo = "Telegram-App", prompt = "" } = {}) {
  if (!cwd) return { task: null, role: "unassigned-dev" };
  const inRepo = cwd.includes(`/${repo}`);
  // The worktree folder is the segment right after `/.t3/worktrees/<repo>/`;
  // a session may have started in a subfolder such as `.../apps/api`.
  const wtMatch = /\/\.t3\/worktrees\/[^/]+\/([^/]+)/.exec(cwd);
  const folder = wtMatch ? wtMatch[1].replace(/-[0-9a-f]{16}$/, "") : "";
  if (!folder) return { task: null, role: inRepo ? "coordination" : "other" };
  if (inRepo && /^t3-/.test(folder)) {
    const exec = executorPrompt(prompt, taskIds);
    if (exec) return exec;
  }
  if (inRepo && /^(hotfix|fix)-/.test(folder) && !/(?:^|-)r\d/.test(folder)) return { task: null, role: "unassigned-dev" };
  const role = /review|^rv-|^ci-/.test(folder) ? "review" : "impl";
  const verify = /^v(\d+)-verify-/.exec(folder);
  if (verify && (!taskIds || taskIds.has(Number(verify[1])))) return { task: Number(verify[1]), role };
  const pr = /(?:^|-)o(\d+)/.exec(folder) ?? /^review-pr(\d+)$/.exec(folder);
  if (pr && prToTask[pr[1]] !== undefined) return { task: prToTask[pr[1]], role };
  // rv-37a-<epoch> (review of task 37) and plan-<slug>-27 (planning of task 27).
  const bare = /^rv-(\d+)[a-z]?-\d{8,}$/.exec(folder) ?? /^plan-.+-(\d+)$/.exec(folder);
  if (bare && (!taskIds || taskIds.has(Number(bare[1])))) return { task: Number(bare[1]), role };
  // rv-c<N>-<epoch>: N is a PR number (via links) or, failing that, a task id.
  const rc = /^rv-c(\d+)[a-z]?-\d{8,}$/.exec(folder);
  if (rc && prToTask[rc[1]] !== undefined) return { task: prToTask[rc[1]], role };
  if (rc && taskIds?.has(Number(rc[1]))) return { task: Number(rc[1]), role };
  const r = /(?:^|-)r(\d+)/.exec(folder);
  if (!r) return { task: null, role: inRepo ? "coordination" : "other" };
  let digits = r[1];
  if (taskIds) while (digits.length > 1 && !taskIds.has(Number(digits))) digits = digits.slice(0, -1);
  return { task: Number(digits), role };
}

// An anonymous `t3-<id>` thread is development, not coordination, when its
// first prompt is an executor brief ("Ты исполнитель … ЗАДАЧА:\n#N",
// "Задача владельца …"), a pasted tasks/ file, or a T3 delegation ("Act as the review sub-agent").
export const DELEGATED_PROMPT = /Act as the [a-z]+ sub-agent/;
const EXECUTOR_PROMPT = new RegExp(`Ты исполнитель|Задача владельца|${DELEGATED_PROMPT.source}`);
const TASK_FILE_PROMPT = /^(?:\[T3 Code:[^\]]*\]\s*)?---\nid: (\d+)\ntitle: /;
function executorPrompt(prompt, taskIds) {
  const file = TASK_FILE_PROMPT.exec((prompt ?? "").trimStart())?.[1];
  if (!prompt || (!file && !EXECUTOR_PROMPT.test(prompt))) return null;
  const n = file ?? /ЗАДАЧА:\s*#(\d+)/.exec(prompt)?.[1];
  const role = prompt.includes("Act as the review sub-agent") ? "review" : "impl";
  if (n && (!taskIds || taskIds.has(Number(n)))) return { task: Number(n), role };
  return { task: null, role: "unassigned-dev" };
}

export function prMap(tasks) {
  const map = {};
  for (const t of tasks)
    for (const m of String(t.links ?? "").matchAll(/#(\d+)/g)) map[m[1]] = t.id;
  return map;
}

// Per task: API-equivalent dollars over all collected history, and percent
// of each account's weekly limit for spend inside the current weekly window
// (weekly percent divided by all weighted tokens seen in that window).
export function attribute({ accounts, spend, tasks }) {
  const prToTask = prMap(tasks);
  const taskIds = tasks.length ? new Set(tasks.map((t) => t.id)) : null;
  const rate = {};
  for (const a of accounts) {
    if (a.weeklyPct === undefined || !a.weeklyResetsAt) continue;
    const start = Date.parse(a.weeklyResetsAt) - WEEK_MS;
    const used = spend.filter((s) => s.account === a.id && Date.parse(s.at) >= start);
    const total = used.reduce((sum, s) => sum + s.weighted, 0);
    if (total > 0) rate[a.id] = { pctPerWeighted: a.weeklyPct / total, start };
  }
  const blank = () => ({ claude: 0, codex: 0, review: 0, tokens: 0, usd: 0, usdClaude: 0, usdCodex: 0, usdReview: 0, models: {}, sessions: 0, firstAt: null, lastAt: null });
  const perTask = {};
  const coordination = blank();
  const otherProjects = blank();
  const unassignedDev = blank();
  const recent = { days: RECENT_DAYS, coordUsd: 0, devUsd: 0 };
  for (const s of spend) {
    const { task, role } = classifyCwd(s.cwd, { prToTask, taskIds, prompt: s.prompt });
    const row = task === null ? (role === "other" ? otherProjects : role === "unassigned-dev" ? unassignedDev : coordination) : (perTask[task] ??= blank());
    const r = rate[s.account];
    const pct = r && Date.parse(s.at) >= r.start ? s.weighted * r.pctPerWeighted : 0;
    const usd = s.usd ?? 0;
    if (row !== otherProjects) recent[row === coordination ? "coordUsd" : "devUsd"] += s.recentUsd ?? 0;
    row[s.provider] += pct;
    row.tokens += s.tokens;
    if (s.inputTokens != null && s.outputTokens != null) {
      row.inputTokens = (row.inputTokens ?? 0) + s.inputTokens;
      row.outputTokens = (row.outputTokens ?? 0) + s.outputTokens;
    }
    row.usd += usd;
    row[s.provider === "claude" ? "usdClaude" : "usdCodex"] += usd;
    const model = s.model ?? "unknown";
    row.models[model] = (row.models[model] ?? 0) + usd;
    const details = (row.modelDetails ??= {});
    const modelRow = (details[model] ??= { tokens: 0, reviewUsd: 0 });
    modelRow.tokens += s.tokens;
    if (priceStatus(model) === "unknown") modelRow.priceStatus = "unknown";
    row.sessions += 1;
    if (role === "review") {
      modelRow.reviewUsd += usd;
      row.review += pct;
      row.usdReview += usd;
    }
    if (s.at && (!row.firstAt || s.at < row.firstAt)) row.firstAt = s.at;
    if (s.at && (!row.lastAt || s.at > row.lastAt)) row.lastAt = s.at;
  }
  const round = (o) =>
    Object.fromEntries(
      Object.entries(o).map(([k, v]) => [k, typeof v === "number" ? Math.round(v * 100) / 100 : k === "models" ? round(v) : v]),
    );
  return {
    perTask: Object.fromEntries(Object.entries(perTask).map(([k, v]) => [k, round(v)])),
    coordination: round(coordination),
    otherProjects: round(otherProjects),
    unassignedDev: round(unassignedDev),
    recent: round(recent),
  };
}

// Account list with the owner's policy attached (config.json "accounts").
// A reading typed in from the provider's own usage page (config
// accounts.<id>.manualQuota) wins only while newer than every automatic one.
// Plans with no 5-hour window (Codex Pro) set noFiveHour.
export function withManualQuota(latest, manual) {
  if (!manual || !Number.isFinite(manual.weeklyPct) || !manual.observedAt) return latest;
  if (latest.observedAt && !latest.error && !newer(manual.observedAt, latest.observedAt)) return latest;
  const { fiveHourPct, fiveHourResetsAt, error, ...rest } = latest;
  return { ...rest, weeklyPct: manual.weeklyPct, weeklyResetsAt: manual.weeklyResetsAt ?? rest.weeklyResetsAt,
    observedAt: manual.observedAt, quotaSource: manual.source ?? "owner-usage-page" };
}

export function buildAccounts({ t3, codex, config, codexQuotaReads = {}, now = new Date() }) {
  const policy = config.accounts ?? {};
  const out = [];
  const claudePolicy = policy.claude ?? {};
  out.push({ id: "claude", provider: "claude", label: claudePolicy.label ?? "Claude Max", ...claudePolicy, weeklyReserveLabel: undefined, minFreeWeeklyPct: effectiveWeeklyReserve({ family: "claude", policy: claudePolicy, config }), ...t3.claude, quotaState: t3.claude.observedAt ? "last_observation" : "unknown", instances: ["claudeAgent"] });
  const instanceAccount = config.codexInstanceAccounts ?? {};
  const ids = new Set([...Object.keys(codex.accounts), ...Object.values(instanceAccount)]);
  for (const id of ids) {
    const fromSessions = codex.accounts[id] ?? {};
    const instances = Object.entries(instanceAccount).filter(([, a]) => a === id).map(([i]) => i);
    // T3's live event wins when it is newer than the last session line.
    let live = {};
    for (const i of instances) {
      const r = t3.codexByInstance[i];
      if (r && newer(r.observedAt, live.observedAt)) live = r;
    }
    const route = config.temporaryCodexPlus;
    const preferred = [route?.bogdanInstance, route?.plusInstance, route?.proInstance].find((i) => instances.includes(i));
    const direct = preferred ? codexQuotaReads[preferred] :
      instances.map((i) => codexQuotaReads[i]).find(Boolean);
    // Fresh windows win for policy; otherwise show the newest dated observation,
    // even when its reset has passed or it is stale, so the measurement is not hidden.
    const candidates = [direct, live, fromSessions].filter((reading) => reading?.observedAt)
      .sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt));
    const freshWeekly = candidates.filter((reading) => quotaWindowCurrent(reading, "weekly", now));
    const freshOther = candidates.filter((reading) => quotaWindowCurrent(reading, "fiveHour", now));
    let latest = freshWeekly[0] ?? freshOther[0] ?? candidates[0] ?? fromSessions;
    const hold = currentWeeklyReading(candidates, now);
    const weeklyHold = hold && { weeklyPct: hold.weeklyPct, weeklyResetsAt: hold.weeklyResetsAt, observedAt: hold.observedAt };
    const p = policy[id] ?? {};
    latest = withManualQuota(latest, p.manualQuota);
    out.push({ id, provider: "codex", label: p.label ?? `Codex ${latest.plan ?? ""}`.trim(), ...p, weeklyReserveLabel: preferred === route?.proInstance && preferred ? undefined : p.weeklyReserveLabel, minFreeWeeklyPct: effectiveWeeklyReserve({ family: "codex", instance: preferred, policy: p, config, plan: latest.plan }), ...latest, weeklyHold: weeklyHold ?? null, id, quotaState: latest.observedAt && !latest.error ? "last_observation" : "unknown", instances });
    if (instances.some((i) => isProtected(i, id, config))) {
      const reserve = ownerReserveFor(id, config);
      Object.assign(out.at(-1), { minFreeWeeklyPct: reserve.weeklyPct, minFreeFiveHourPct: reserve.fiveHourPct, evening: undefined });
    }
  }
  return out;
}

const DAY_MS = 86_400_000;
const isDay = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

// One usable 30-day report out of a cached summary. Exactly 30 days (the T3
// default) is taken whole. A broader report is cut to its last 30 calendar days
// ending at untilDay using its dated daily buckets; undated or too short
// reports yield nothing rather than an invented or prorated figure.
function thirtyDaySummary(summary) {
  const { sinceDay, untilDay, buckets } = summary ?? {};
  if (!Array.isArray(buckets) || !isDay(sinceDay) || !isDay(untilDay)) return null;
  const span = Date.parse(untilDay) - Date.parse(sinceDay);
  if (span < 29 * DAY_MS) return null;
  if (span === 29 * DAY_MS) return { sinceDay, buckets };
  const from = new Date(Date.parse(untilDay) - 29 * DAY_MS).toISOString().slice(0, 10);
  if (!buckets.every((b) => isDay(b?.day))) return null;
  return { sinceDay: from, buckets: buckets.filter((b) => b.day >= from && b.day <= untilDay) };
}

export function readT3Spend(home = HOME) {
  try {
    const { entries } = JSON.parse(readFileSync(join(home, ".t3", "userdata", "usage-summary-cache-v1.json"), "utf8"));
    const usable = entries.map(({ summary }) => ({ summary, window: thirtyDaySummary(summary) }))
      .filter(({ summary, window }) => window?.buckets.length && typeof summary.readAt === "string")
      .sort((x, y) => y.summary.readAt.localeCompare(x.summary.readAt))[0];
    if (!usable) return null;
    const byProvider = {};
    for (const { provider, costUsd, unpricedRecords } of usable.window.buckets) {
      const row = (byProvider[provider] ??= { usd: 0, unpricedRecords: 0 });
      row.usd += costUsd ?? 0;
      row.unpricedRecords += unpricedRecords ?? 0;
    }
    const { untilDay, readAt, timeZone } = usable.summary;
    return { sinceDay: usable.window.sinceDay, untilDay, readAt, ...(typeof timeZone === "string" && timeZone && { timeZone }), byProvider };
  } catch {
    return null;
  }
}

// Tasks that exist only as GitHub Issues (issues.mjs sync writes their ids). Without
// them the spend of branch r2700-… would go to task 270, the longest known prefix.
export function withIssueIds(tasks, dir = STATE_DIR) {
  let ids = [];
  try { ids = JSON.parse(readFileSync(join(dir, "issue-queue.json"), "utf8")); } catch {}
  const known = new Set(tasks.map((t) => t.id));
  return tasks.length ? [...tasks, ...ids.filter((id) => !known.has(id)).map((id) => ({ id }))] : tasks;
}

// `base` is an earlier collect() result: its spend is reused as is (reading every
// transcript takes about half a minute), while limits are read again, so they are
// the same as after a full read. `recent` therefore ends at base.at: a base serves
// one short pass, never a later spend report.
export function collect({ tasks = [], now = Date.now(), home = HOME, t3Home = join(home, ".t3"), config = readConfig(), codexQuotaReads = {}, base = null } = {}) {
  // Dollars are kept for the whole history the agents left on disk.
  const since = base ? Date.parse(base.at) - 60_000 : now - 120 * 24 * 3600 * 1000;
  const t3 = limitsFromT3Logs(join(t3Home, "userdata", "logs", "provider"));
  const stateDir = home === HOME ? STATE_DIR : join(home, ".config", "nexeloq-agents");
  let ledger = null, dailyLedgerWritable = true, ledgerIncomplete = false;
  try { ledger = base?.dailySpend && base?.dailyTimeZone ? { rows: base.dailySpend, timeZone: base.dailyTimeZone, confirmed: base.dailyTimeZoneFinal, incomplete: base.ledgerIncomplete } : readDailyLedger(stateDir); }
  catch {
    ledgerIncomplete = true;
    try { quarantineDailyLedger(stateDir); } catch { dailyLedgerWritable = false; }
  }
  try { ledgerIncomplete ||= readdirSync(stateDir).some((name) => name.startsWith("usage-daily.quarantine-")); } catch {}
  ledgerIncomplete ||= Boolean(ledger?.incomplete);
  const t3Period = readT3Period(home);
  const t3PeriodSummary = t3Period && { sinceDay: t3Period.sinceDay, untilDay: t3Period.untilDay, readAt: t3Period.readAt,
    timeZone: t3Period.timeZone, totalUsd: t3Period.buckets.reduce((sum, bucket) => sum + (bucket.costUsd ?? 0), 0) };
  const dailyTimeZoneFinal = Boolean(ledger?.confirmed || t3Period);
  const timeZone = ledger?.confirmed ? ledger.timeZone : t3Period?.timeZone ?? ledger?.timeZone ?? base?.dailyTimeZone ?? "UTC";
  const rebucket = Boolean(ledger && !ledger.confirmed && t3Period && ledger.timeZone !== timeZone);
  const recentSince = now - RECENT_DAYS * DAY_MS;
  const dirs = [join(home, ".codex", "sessions"), join(home, ".codex", "archived_sessions")];
  const selected = new Map();
  for (const dir of dirs) for (const file of walk(dir, (p) => p.endsWith(".jsonl") && isRecentFile(since)(p))) {
    const name = basename(file);
    const id = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i.exec(name)?.[1];
    const key = id ?? file;
    const previous = selected.get(key);
    let size;
    try { size = statSync(file).size; } catch { continue; }
    if (!previous || size > previous.size) selected.set(key, { file, size });
  }
  const chosen = new Set([...selected.values()].map(({ file }) => file));
  const scans = dirs.map((dir) => codexSessions(dir, since, { recentSince, timeZone, match: (file) => chosen.has(file) }));
  const codex = { accounts: {}, spend: scans.flatMap((scan) => scan.spend) };
  for (const scan of scans) for (const [id, account] of Object.entries(scan.accounts))
    if (newer(account.observedAt, codex.accounts[id]?.observedAt)) codex.accounts[id] = account;
  for (const [id, prior] of Object.entries(base?.codexAccounts ?? {}))
    if (!newer(codex.accounts[id]?.observedAt, prior.observedAt)) codex.accounts[id] = prior;
  const spend = base ? [] : [...codex.spend, ...claudeSessions(join(home, ".claude", "projects"), since, { recentSince, timeZone })];
  const accounts = buildAccounts({ t3, codex, config, codexQuotaReads, now: new Date(now) });
  const knownTasks = config.issueQueue ? withIssueIds(tasks) : tasks;
  const { perTask, coordination, otherProjects, unassignedDev, recent } = base ?? attribute({ accounts: accounts.filter((a) => a.id), spend, tasks: knownTasks });
  if (base?.dailySpend && (t3Period?.readAt === base.reconciliation?.readAt || (!t3Period && !base.reconciliation))) {
    return { ...base, at: new Date(now).toISOString(), accounts, codexAccounts: codex.accounts, codexQuotaReads,
      codexInstanceQuotas: t3.codexByInstance, t3Spend: readT3Spend(home), t3PeriodSummary, dailyLedgerSkip: true };
  }
  const prior = rebucket ? [] : base?.dailySpend ?? ledger?.rows ?? readUsageState(join(stateDir, basename(USAGE_FILE)))?.dailySpend ?? [];
  const retained = new Map(prior.filter((row) => Date.parse(row.kind === "undated" ? row.toDay : row.day) >= now - 121 * DAY_MS).map((row) => [`${row.session}\0${row.day}\0${row.model}`, row]));
  const undatedKeys = new Map();
  for (const [key, row] of retained) if (row.kind === "undated") { const keys = undatedKeys.get(row.session) ?? []; keys.push(key); undatedKeys.set(row.session, keys); }
  const taskIds = knownTasks.length ? new Set(knownTasks.map((task) => task.id)) : null;
  const prToTask = prMap(knownTasks);
  const observedSessions = [];
  for (const session of spend) {
    const sessionId = createHash("sha256").update(`${session.provider}:${session.session}`).digest("hex");
    if (session.provider === "codex") { observedSessions.push(sessionId); for (const key of undatedKeys.get(sessionId) ?? []) retained.delete(key); }
    const { task, role } = classifyCwd(session.cwd, { taskIds, prToTask, prompt: session.prompt });
    for (const row of session.daily ?? []) {
      const { identity, eventKey, ...amounts } = row;
      const id = identity ?? (eventKey == null ? sessionId : createHash("sha256").update(`${sessionId}:${eventKey}`).digest("hex"));
      const key = `${id}\0${row.day}\0${row.model}`;
      const old = retained.get(key);
      if (!old || row.tokens >= old.tokens) retained.set(key, { ...amounts, session: id, provider: session.provider,
        task: !tasks.length && old?.task != null ? old.task : task, role: !tasks.length && old?.task != null ? old.role : role });
    }
  }
  const dailySpend = [...retained.values()];
  const preliminary = (rebucket ? ledger.rows : ledger?.preliminary ?? []).filter((row) => Date.parse(row.kind === "undated" ? row.toDay : row.day) >= now - 119 * DAY_MS);
  const totals = (rows) => { const result = new Map(); for (const row of rows) { const key = `${row.session}\0${row.model}`; result.set(key, (result.get(key) ?? 0) + row.tokens); } return result; };
  const currentTotals = totals(dailySpend), preliminaryTotals = totals(preliminary);
  const incomplete = [...preliminaryTotals].some(([key, tokens]) => (currentTotals.get(key) ?? 0) < tokens);
  const reconciliationError = ledgerIncomplete ? "История расходов неполна: повреждённые данные сохранены в карантине" : !t3Period ? "Нет сводки T3 за неделю и дольше" : t3Period.timeZone !== timeZone ? "Часовой пояс сводки T3 отличается от сохранённой истории" : incomplete ? "Предварительная история неполна: часть журналов не удалось пересчитать" : null;
  const reconciliation = reconciliationError ? null : { ...reconcileDaily(dailySpend, t3Period), localReadAt: new Date(now).toISOString() };
  return { at: new Date(now).toISOString(), accounts, codexAccounts: codex.accounts, codexQuotaReads, codexInstanceQuotas: t3.codexByInstance, t3Spend: readT3Spend(home), t3PeriodSummary, dailySpend, observedSessions, dailyTimeZone: timeZone, dailyTimeZoneFinal, dailyLedgerWritable, dailyLedgerSkip: Boolean(base), ledgerIncomplete, preliminaryIncomplete: incomplete, reconciliationError, reconciliation, perTask, coordination, otherProjects, unassignedDev, recent };
}

function providerProfiles(t3Home) {
  try {
    return JSON.parse(readFileSync(join(t3Home, "userdata", "settings.json"), "utf8")).providerInstances ?? {};
  } catch {
    return {};
  }
}

// One live app-server read of one exact profile. A failed read is retained as an
// observation, so cached percentages cannot masquerade as current usage.
export async function readInstanceQuota(id, { config = readConfig(), t3Home = join(HOME, ".t3"), timeout } = {}) {
  const { limit, ...reading } = await readCodexQuota({
    profile: providerProfiles(t3Home)[id], binding: config.codexQuotaBindings?.[id], accountId: config.codexInstanceAccounts?.[id],
  }, { timeout });
  return limit ? { ...reading, plan: limit.planType,
    ...codexWindows(limit.primary, limit.secondary, "usedPercent", "windowDurationMins", "resetsAt") } : reading;
}

// A fresh read is opt-in per exact profile.
export async function collectWithQuotaReads(options = {}) {
  const { config = readConfig(), t3Home = join(HOME, ".t3") } = options;
  const ids = new Set([config.temporaryCodexPlus?.proInstance, ...Object.keys(config.codexQuotaBindings ?? {})].filter(Boolean));
  const reads = await Promise.all([...ids].map(async (id) => [id, await readInstanceQuota(id, { config, t3Home })]));
  return collect({ ...options, config, t3Home, codexQuotaReads: Object.fromEntries(reads) });
}

// Writers without a live read (session logs, a typed-in figure) must not replace
// newer numbers: the owner's bot shows exactly what is saved here.
const QUOTA_FIELDS = ["weeklyPct", "weeklyResetsAt", "fiveHourPct", "fiveHourResetsAt", "fableWeeklyPct",
  "fableWeeklyResetsAt", "observedAt", "quotaSource", "quotaState", "plan", "status", "error", "denied", "weeklyHold"];
const hasNumbers = (a) => Number.isFinite(a?.weeklyPct) || Number.isFinite(a?.fiveHourPct);
export function keepNewerReadings(prior = [], next = []) {
  return next.map((account) => {
    const old = prior.find((a) => a.id && a.id === account.id);
    if (!hasNumbers(old) || (hasNumbers(account) && !(Date.parse(old.observedAt) > (Date.parse(account.observedAt) || 0)))) return account;
    const merged = { ...account };
    for (const key of QUOTA_FIELDS) {
      if (old[key] === undefined) delete merged[key];
      else merged[key] = old[key];
    }
    return merged;
  });
}

export function readUsageState(file = USAGE_FILE) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

// Writes the current state and appends one line per run to the history used
// for day-over-day deltas; the history keeps the last 500 runs.
export function saveUsageState(state, dir = STATE_DIR) {
  mkdirSync(dir, { recursive: true });
  state = { ...state, accounts: keepNewerReadings(readUsageState(join(dir, basename(USAGE_FILE)))?.accounts, state.accounts) };
  if (state.dailyLedgerSkip && state.dailySpend) {
    state = { ...state };
    delete state.dailySpend;
    delete state.observedSessions;
  } else if (state.dailyLedgerWritable !== false && state.dailySpend && state.dailyTimeZone) {
    try {
      saveDailyLedger(dir, state.dailySpend, state.dailyTimeZone, state.dailyTimeZoneFinal, state.ledgerIncomplete, state.observedSessions, state.at, state.preliminaryIncomplete);
      state = { ...state };
      delete state.dailySpend;
      delete state.observedSessions;
    }
    catch {
      try { readDailyLedger(dir); } catch { try { quarantineDailyLedger(dir); } catch {} }
      state = { ...state, reconciliation: null, reconciliationError: "История расходов неполна: сохранение не удалось", ledgerIncomplete: true };
    }
  }
  writeFileSync(join(dir, basename(USAGE_FILE)), `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  const line = JSON.stringify({
    at: state.at,
    accounts: state.accounts.map(({ id, weeklyPct, fiveHourPct, weeklyResetsAt }) => ({ id, weeklyPct, fiveHourPct, weeklyResetsAt })),
  });
  const file = join(dir, basename(HISTORY_FILE));
  const lines = existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
  lines.push(line);
  writeFileSync(file, `${lines.slice(-500).join("\n")}\n`, { mode: 0o600 });
}

export function readHistory(dir = STATE_DIR) {
  try {
    return readFileSync(join(dir, basename(HISTORY_FILE)), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  } catch {
    return [];
  }
}

export { dirname };
