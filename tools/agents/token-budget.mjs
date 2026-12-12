// Development-only: token spend per closed task, weekly trend, input-vs-output
// share and over-budget flags. Pure functions over tasks + usage perTask rows
// (usage-collect.mjs); rules in docs/agents/PROGRESS_AND_USAGE.md.
export const BUDGET_WINDOW = 10; // default budget: median of the last N closed tasks
export const BUDGET_FACTOR = 1.5;
export const READ_HEAVY_DELTA = 0.005; // input share above the closed-task median that points at extra reading
export const MIN_SAMPLE = 3; // closed tasks needed before the median budget applies
export const CLOSED = new Set(["done", "accepting"]);

const DAY = 86_400_000;
const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

const spendOf = (perTask, id) => perTask?.[id] ?? perTask?.[String(id)] ?? null;
const inputOf = (s) => s.inputTokens ?? Math.max(0, (s.tokens ?? 0) - (s.outputTokens ?? 0));
const hasSplit = (s) => s.inputTokens !== undefined;

// tokenBudget may be written as 2000000, 2e6, 2M or 500k.
export function parseBudget(v) {
  if (typeof v === "number") return v > 0 ? v : null;
  const m = /^(\d+(?:\.\d+)?(?:e\d+)?)\s*([kKmM]?)$/.exec(String(v ?? "").trim());
  if (!m) return null;
  return Number(m[1]) * ({ k: 1e3, m: 1e6 }[m[2].toLowerCase()] ?? 1) || null;
}
const fmtK = (n) => (n < 10_000 ? `${round(n / 1000, 1)}k` : `${Math.round(n / 1000)}k`);

export function median(values) {
  if (!values.length) return null;
  const v = [...values].sort((a, b) => a - b);
  const mid = v.length >> 1;
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

// Monday 00:00 UTC of the week containing the instant.
export function weekStart(iso) {
  const d = new Date(iso);
  const day = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - day * DAY).toISOString().slice(0, 10);
}

// Closed tasks that have spend, oldest close (lastAt) first.
export function closedRows(tasks, perTask) {
  return tasks
    .filter((t) => CLOSED.has(t.status))
    .map((t) => ({ t, s: spendOf(perTask, t.id) }))
    .filter(({ s }) => s && s.tokens > 0 && s.lastAt)
    .sort((a, b) => a.s.lastAt.localeCompare(b.s.lastAt));
}

// Tokens, API-equivalent dollars and input share per closed task, by week.
export function weeklyTrend(tasks, perTask) {
  const weeks = new Map();
  for (const { t, s } of closedRows(tasks, perTask)) {
    const key = weekStart(s.lastAt);
    const w = weeks.get(key) ?? { week: key, tasks: 0, tokens: 0, usd: 0, input: 0, output: 0, split: 0, ids: [] };
    w.tasks += 1;
    w.tokens += s.tokens;
    w.usd += s.usd ?? 0;
    if (hasSplit(s)) {
      w.input += s.inputTokens;
      w.output += s.outputTokens ?? 0;
      w.split += s.tokens;
    }
    w.ids.push(t.id);
    weeks.set(key, w);
  }
  return [...weeks.values()]
    .sort((a, b) => a.week.localeCompare(b.week))
    .map((w) => ({
      week: w.week,
      tasks: w.tasks,
      ids: w.ids,
      tokensPerTask: Math.round(w.tokens / w.tasks),
      usdPerTask: round(w.usd / w.tasks),
      // null when only legacy rows (no input/output split) are in the week
      inputShare: w.split ? round(w.input / w.split, 3) : null,
      outputShare: w.split ? round(w.output / w.split, 3) : null,
    }));
}

// Budget in tokens: the task's own `tokenBudget`, else median of the last
// BUDGET_WINDOW closed tasks (excluding the task itself) times BUDGET_FACTOR.
export function taskBudget(task, closed) {
  const own = parseBudget(task.tokenBudget);
  if (own) return { tokens: own, source: "task" };
  const last = closed.filter(({ t }) => t.id !== task.id).slice(-BUDGET_WINDOW).map(({ s }) => s.tokens);
  const m = median(last);
  return last.length < MIN_SAMPLE ? null : { tokens: Math.round(m * BUDGET_FACTOR), source: `median of last ${last.length} closed x${BUDGET_FACTOR}` };
}

function reasonFor(s, budget, medianShare) {
  const parts = [`${fmtK(s.tokens)} tokens > budget ${fmtK(budget.tokens)} (${budget.source})`];
  const input = inputOf(s);
  if (hasSplit(s) && medianShare !== null && s.tokens && input / s.tokens - medianShare >= READ_HEAVY_DELTA)
    parts.push(`reading share ${round((input / s.tokens) * 100, 1)}% vs ${round(medianShare * 100, 1)}% typical: too many files read, use graphify`);
  if ((s.sessions ?? 0) >= 8) parts.push(`${s.sessions} agent sessions: rework or restarts`);
  if (s.usd && (s.usdReview ?? 0) / s.usd >= 0.4) parts.push(`${Math.round((s.usdReview / s.usd) * 100)}% spent on review/fix`);
  return parts.join("; ");
}

// Flags for every open started task (in_progress, accepting) whose tokens exceed its budget.
export function overBudget(tasks, perTask) {
  const closed = closedRows(tasks, perTask);
  const shares = closed.filter(({ s }) => hasSplit(s)).map(({ s }) => s.inputTokens / s.tokens);
  const medianShare = median(shares);
  const out = [];
  for (const t of tasks) {
    if (t.status === "queued" || t.status === "done") continue; // done tasks are history, not a launch signal
    const s = spendOf(perTask, t.id);
    if (!s?.tokens) continue;
    const budget = taskBudget(t, closed);
    if (!budget || s.tokens <= budget.tokens) continue;
    out.push({ id: t.id, title: t.title, status: t.status, tokens: s.tokens, budget: budget.tokens, source: budget.source, reason: reasonFor(s, budget, medianShare) });
  }
  return out.sort((a, b) => b.tokens / b.budget - a.tokens / a.budget);
}

export function summarizeBudget(tasks, perTask) {
  return { trend: weeklyTrend(tasks, perTask), overBudget: overBudget(tasks, perTask) };
}
