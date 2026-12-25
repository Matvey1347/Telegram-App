// Development-only: coordination-vs-development spend metric (R103).
// Pure functions over usage state (usage-collect.mjs); never runs in production.
export const COORDINATION_LIMIT_PCT = 25;
export const SAVING_PREFIX = "Экономия:";

const usd = (n) => `$${Math.round(n)}`;
const pct = (n) => Math.round(n);

// Coordination share of development spend, in API-equivalent dollars.
// perTask rows are executors by task; `coordination` is the coordinator threads.
export function costRatio(state, { limitPct = COORDINATION_LIMIT_PCT } = {}) {
  const coordUsd = state?.coordination?.usd ?? 0;
  const devUsd = Object.values(state?.perTask ?? {}).reduce((s, r) => s + (r.usd ?? 0), 0) + (state?.unassignedDev?.usd ?? 0);
  const ratioPct = devUsd > 0 ? (coordUsd / devUsd) * 100 : null;
  const exceeded = ratioPct !== null && ratioPct > limitPct;
  const line = ratioPct === null
    ? "Координация: нет данных о расходах на разработку."
    : `Координация ${pct(ratioPct)}% от разработки (${usd(coordUsd)} из ${usd(devUsd)}, порог ${limitPct}%)${exceeded ? ": превышен" : ""}.`;
  return { coordUsd, devUsd, ratioPct, limitPct, exceeded, line };
}

// Tasks over their own dollar budget (front matter `budget`, API-equivalent $).
export function overBudget(tasks, state) {
  const out = [];
  for (const t of tasks) {
    const spent = state?.perTask?.[t.id]?.usd;
    if (t.budget && spent > t.budget)
      out.push({ id: t.id, title: t.title, budget: t.budget, spent, line: `#${t.id} ${t.title}: ${usd(spent)} при бюджете ${usd(t.budget)}.` });
  }
  return out;
}

// The same share over the last days. The whole-history ratio moves too slowly to
// show whether a saving measure works (#9874).
export function recentLine(state, { limitPct = COORDINATION_LIMIT_PCT } = {}) {
  const { days, coordUsd, devUsd } = state?.recent ?? {};
  if (!(devUsd > 0)) return null;
  const ratioPct = (coordUsd / devUsd) * 100;
  return `За ${days} дней: ${pct(ratioPct)}% (${usd(coordUsd)} из ${usd(devUsd)}, порог ${limitPct}%)${ratioPct > limitPct ? ": превышен" : ""}.`;
}

// Flags for the digest and the site: ratio first, then budget overruns.
export function costFlags(tasks, state, opts) {
  const r = costRatio(state, opts);
  const flags = [];
  if (r.ratioPct !== null) flags.push(r.line);
  const recent = recentLine(state, opts);
  if (recent) flags.push(recent);
  for (const b of overBudget(tasks, state)) flags.push(b.line);
  return { ratio: r, flags };
}

export function costActions(tasks, state) {
  const actions = [];
  const ratio = costRatio(state);
  if (ratio.exceeded) {
    const [model, amount] = Object.entries(state.coordination?.models ?? {})
      .sort((a, b) => b[1] - a[1])[0] ?? [];
    if (model) actions.push(`Координация: больше всего у ${model} (${usd(amount)}). Сверять CI по уведомлениям; сбор статусов и короткие сводки отдавать Haiku или Luna.`);
  }
  const inWork = tasks.filter(task => task.status === "in_progress")
    .map(task => ({ task, spend: state?.perTask?.[task.id]?.usd ?? 0 }))
    .sort((a, b) => b.spend - a.spend)[0];
  if (inWork?.spend > 0) {
    actions.push(`#${inWork.task.id} — ${usd(inWork.spend)} в работе. Перед новой итерацией проверить последний PR и выделить один проверяемый сценарий. Сначала узкий прогон R75, полный — перед PR.`);
  }
  const ready = tasks.filter(task => task.status === "accepting");
  if (ready.length) {
    actions.push(`В очереди приёмки: ${ready.length}. Сгруппировать проверки по тестовому воркспейсу и переиспользовать вход и данные; закрывать задачи по результатам сценариев.`);
  }
  return actions;
}

// A saving task is proposed when a limit is exceeded and none is open yet.
export function proposeSavingTask(tasks, state, opts) {
  const { ratio, flags } = costFlags(tasks, state, opts);
  const breached = ratio.exceeded || overBudget(tasks, state).length > 0;
  const open = tasks.some((t) => t.title.startsWith(SAVING_PREFIX) && t.status !== "done");
  if (!breached || open) return null;
  const id = Math.max(0, ...tasks.map((t) => t.id)) + 1;
  const title = `${SAVING_PREFIX} снизить расход ${ratio.exceeded ? "на координацию" : "сверх бюджета задач"}`;
  const body = `Превышен порог расходов.\n${flags.join("\n")}\nЗадача с пометкой «экономия» запускается без согласования и идёт перед остальными.`;
  const text = `---\nid: ${id}\ntitle: ${title}\nproject: nexeloq\nstage: 1\nstatus: queued\norder: 0\ndepends: []\nlinks: R103\nestimate: 2\n---\n${body}\n`;
  return { id, title, file: `${id}-saving-cost.md`, text };
}
