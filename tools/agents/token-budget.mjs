// Development-only: token spend per closed task, weekly trend, input-vs-output
// share and over-budget flags. Pure functions over tasks + usage perTask rows
// (usage-collect.mjs); rules in docs/agents/PROGRESS_AND_USAGE.md.
export const BUDGET_WINDOW = 10; // default budget: median of the last N closed tasks
export const BUDGET_FACTOR = 1.5;
export const READ_HEAVY_SHARE = 0.97; // input (incl. cache) share that points at reading, not writing
export const CLOSED = new Set(["done", "accepting"]);

const DAY = 86_400_000;
const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

const spendOf = (perTask, id) => perTask?.[id] ?? perTask?.[String(id)] ?? null;
const inputOf = (s) => s.inputTokens ?? Math.max(0, (s.tokens ?? 0) - (s.outputTokens ?? 0));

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
    const w = weeks.get(key) ?? { week: key, tasks: 0, tokens: 0, usd: 0, input: 0, output: 0, ids: [] };
    w.tasks += 1;
    w.tokens += s.tokens;
    w.usd += s.usd ?? 0;
    w.input += inputOf(s);
    w.output += s.outputTokens ?? 0;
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
      inputShare: w.tokens ? round(w.input / w.tokens, 3) : 0,
      outputShare: w.tokens ? round(w.output / w.tokens, 3) : 0,
    }));
}

// Budget in tokens: the task's own `tokenBudget`, else median of the last
// BUDGET_WINDOW closed tasks (excluding the task itself) times BUDGET_FACTOR.
export function taskBudget(task, closed) {
  if (Number.isFinite(task.tokenBudget) && task.tokenBudget > 0) return { tokens: task.tokenBudget, source: "task" };
  const last = closed.filter(({ t }) => t.id !== task.id).slice(-BUDGET_WINDOW).map(({ s }) => s.tokens);
  const m = median(last);
  return m === null ? null : { tokens: Math.round(m * BUDGET_FACTOR), source: `median of last ${last.length} closed x${BUDGET_FACTOR}` };
}

function reasonFor(s, budget) {
  const parts = [`${Math.round(s.tokens / 1000)}k tokens > budget ${Math.round(budget.tokens / 1000)}k (${budget.source})`];
  const input = inputOf(s);
  if (s.tokens && input / s.tokens >= READ_HEAVY_SHARE) parts.push(`${Math.round((input / s.tokens) * 100)}% is reading (input/cache): too many files read, use graphify`);
  if ((s.sessions ?? 0) >= 8) parts.push(`${s.sessions} agent sessions: rework or restarts`);
  if (s.usd && (s.usdReview ?? 0) / s.usd >= 0.4) parts.push(`${Math.round((s.usdReview / s.usd) * 100)}% spent on review/fix`);
  return parts.join("; ");
}

// Flags for every started task (not queued) whose tokens exceed its budget.
export function overBudget(tasks, perTask) {
  const closed = closedRows(tasks, perTask);
  const out = [];
  for (const t of tasks) {
    if (t.status === "queued") continue;
    const s = spendOf(perTask, t.id);
    if (!s?.tokens) continue;
    const budget = taskBudget(t, closed);
    if (!budget || s.tokens <= budget.tokens) continue;
    out.push({ id: t.id, title: t.title, status: t.status, tokens: s.tokens, budget: budget.tokens, source: budget.source, reason: reasonFor(s, budget) });
  }
  return out.sort((a, b) => b.tokens / b.budget - a.tokens / a.budget);
}

export function summarizeBudget(tasks, perTask) {
  return { trend: weeklyTrend(tasks, perTask), overBudget: overBudget(tasks, perTask) };
}
