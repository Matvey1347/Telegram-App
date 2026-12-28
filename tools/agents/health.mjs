// Development-only: spend against estimate per task, stuck detection and stage
// totals (task 92). Pure functions over tasks + usage perTask rows + activity;
// token trend and token budget stay in token-budget.mjs. Rules:
// docs/agents/PROGRESS_AND_USAGE.md ("Бюджет и застревание").
export const WARN = 1.5;
export const CRITICAL = 2;
export const STUCK_HOURS = 3; // spend kept growing this long after the last movement
export const RECENT_DAYS = 7; // closed tasks are checked this long after the last spend
const HOUR = 3_600_000;
const OPEN = new Set(["in_progress", "accepting"]);
const CLOSED = new Set(["done"]);
const round = (n) => Math.round(n * 10) / 10;
const spendOf = (perTask, id) => perTask?.[id] ?? perTask?.[String(id)] ?? null;
const pp = (s) => (s?.claude ?? 0) + (s?.codex ?? 0);

// "Подтверждено: ..." in the task body: a deliberate overrun (critical task).
export const confirmedOverrun = (t) => /^\s*(?:Превышение подтверждено|Overrun confirmed)(?![\p{L}])/imu.test(t.body ?? "");

// activity: Map task id -> ISO time of the last commit, merged PR or status change.
export function taskHealth({ tasks, perTask, activity = new Map(), now = new Date(), detectStuck = true }) {
  const rows = [];
  for (const t of tasks) {
    const s = spendOf(perTask, t.id);
    const spent = pp(s);
    const open = OPEN.has(t.status);
    // closed recently: by the last spend or by the status change (task file commit)
    const closedAt = Math.max(Date.parse(s?.lastAt) || 0, Date.parse(activity.get?.(t.id)) || 0);
    const recent = CLOSED.has(t.status) && closedAt && now - closedAt <= RECENT_DAYS * 24 * HOUR;
    if (!s || !spent || !(open || recent)) continue;
    const flags = [];
    const ratio = t.estimate ? spent / t.estimate : null;
    if (ratio !== null && ratio > CRITICAL) flags.push(`выше ${CRITICAL}×`);
    else if (ratio !== null && ratio > WARN) flags.push(`выше ${WARN}×`);
    let idleHours = null;
    if (detectStuck && t.status === "in_progress") {
      const last = Date.parse(activity.get?.(t.id) ?? s.firstAt);
      const grew = Date.parse(s.lastAt);
      if (Number.isFinite(last) && Number.isFinite(grew) && grew - last >= STUCK_HOURS * HOUR) {
        idleHours = Math.floor((grew - last) / HOUR);
        flags.push(`нет движения ${idleHours} ч при росте расхода`);
      }
    }
    if (!flags.length) continue;
    const confirmed = confirmedOverrun(t);
    rows.push({ id: t.id, title: t.title, status: t.status, spent: round(spent), estimate: t.estimate || null, ratio: ratio === null ? null : round(ratio), idleHours, flags, confirmed });
  }
  return rows.sort((a, b) => (b.ratio ?? 0) - (a.ratio ?? 0));
}

// Spend against the sum of estimates, per stage (tasks with spend or open work).
export function stageHealth(tasks, perTask) {
  const stages = new Map();
  for (const t of tasks) {
    if (t.status === "cancelled") continue;
    const st = stages.get(t.stage) ?? { stage: t.stage, spent: 0, estimate: 0 };
    st.spent += pp(spendOf(perTask, t.id));
    st.estimate += t.estimate || 0;
    stages.set(t.stage, st);
  }
  return [...stages.values()].sort((a, b) => a.stage - b.stage).map((s) => ({ ...s, spent: round(s.spent), ratio: s.estimate ? round(s.spent / s.estimate) : null }));
}

export const healthLine = (r) =>
  `#${r.id} ${r.title}: ${r.spent} п.п.${r.estimate ? ` при оценке ${r.estimate}` : ""} — ${r.flags.join(", ")}${r.confirmed ? " (превышение подтверждено)" : ""}.`;

export function summarizeHealth({ tasks, perTask, activity, now, detectStuck = true }) {
  const rows = taskHealth({ tasks, perTask, activity, now, detectStuck });
  return { rows, stages: stageHealth(tasks, perTask), lines: rows.map(healthLine) };
}

// Last movement per task from git: commits touching the task file on main and
// merge dates of the PRs named in `links`. Injected data keeps this testable.
export function activityMap(tasks, { fileCommits = {}, merges = [] }) {
  const out = new Map();
  for (const t of tasks) {
    const prs = new Set([...String(t.links ?? "").matchAll(/#(\d+)/g)].map((m) => Number(m[1])));
    const times = [fileCommits[t.id], ...merges.filter((m) => prs.has(m.number)).map((m) => m.date)].filter(Boolean);
    if (times.length) out.set(t.id, times.map((x) => new Date(x).toISOString()).sort().at(-1));
  }
  return out;
}
