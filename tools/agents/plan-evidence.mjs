// Development-only: acceptance evidence for R103 "plan once on a strong model,
// code on Haiku/Sonnet, spend below the median" (R140). Pure functions over the
// task queue and usage state (usage-collect.mjs); never runs in production.
import { existsSync } from "node:fs";
import { join } from "node:path";

export const STRONG_PLAN = /opus|fable|sol\b/i;
export const CHEAP_CODE = /haiku|sonnet/i;
export const MIN_COMPARABLE = 3;

export function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const usdOf = (state, id) => state?.perTask?.[id]?.usd ?? 0;

// Past tasks of the same estimate that are done and cost something; fewer than
// MIN_COMPARABLE of them widens the set to every done task with spend.
function comparableTasks(tasks, state, id, estimate, exclude) {
  const past = tasks.filter((t) => t.id !== id && !exclude.has(t.id) && t.status === "done" && usdOf(state, t.id) > 0);
  const same = past.filter((t) => t.estimate === estimate);
  return same.length >= MIN_COMPARABLE ? same : past;
}

export function planEvidence(tasks, state, ids, { planExists = (p) => existsSync(join(process.cwd(), p)) } = {}) {
  const exclude = new Set(ids);
  return ids.map((id) => {
    const t = tasks.find((x) => x.id === id);
    if (!t) return { id, ok: false, missing: true, criteria: {} };
    const row = state?.perTask?.[id] ?? {};
    const models = Object.entries(row.models ?? {}).filter(([, usd]) => usd > 0);
    const hasPlan = Boolean(t.plan && t.plan_model);
    const planFile = t.plan && planExists(t.plan);
    const planOnce = !hasPlan
      ? { ok: null, note: "нет данных: в файле задачи не заданы plan и plan_model" }
      : !planFile ? { ok: false, note: `файл плана ${t.plan} не найден` }
      : !STRONG_PLAN.test(t.plan_model) ? { ok: false, note: `модель плана ${t.plan_model} не сильная` }
      : { ok: true, note: `${t.plan}, модель ${t.plan_model}` };
    const code = models.filter(([m]) => m !== t.plan_model);
    const expensive = code.filter(([m]) => !CHEAP_CODE.test(m)).map(([m]) => m);
    const codeCheap = !code.length ? { ok: null, note: "нет данных: нет записей расхода исполнителей" }
      : expensive.length ? { ok: false, note: `код не на Haiku/Sonnet: ${expensive.join(", ")}` }
      : { ok: true, note: code.map(([m]) => m).join(", ") };
    const comparable = comparableTasks(tasks, state, id, t.estimate, exclude);
    const med = median(comparable.map((c) => usdOf(state, c.id)));
    const usd = usdOf(state, id);
    const belowMedian = med === null ? { ok: null, note: "нет данных: нет сопоставимых прошлых задач" }
      : { ok: usd < med, note: `$${usd.toFixed(2)} против медианы $${med.toFixed(2)}` };
    const criteria = { planOnce, codeCheap, belowMedian };
    return {
      id, title: t.title, plan: t.plan ?? null, planModel: t.plan_model ?? null, usd, models: Object.fromEntries(models),
      comparable: comparable.map((c) => c.id), median: med, criteria,
      ok: Object.values(criteria).every((c) => c.ok === true),
    };
  });
}

const verdict = (c) => (c.ok === true ? "да" : c.ok === false ? "нет" : "нет данных");
const LABELS = { planOnce: "план один раз сильной моделью", codeCheap: "код на Haiku/Sonnet", belowMedian: "расход ниже медианы" };

export function renderPlanEvidence(results) {
  return results.map((r) => {
    if (r.missing) return `#${r.id}: задачи нет в очереди.`;
    const lines = [`#${r.id} ${r.title}: ${r.ok ? "критерии выполнены" : "критерии не доказаны"}`,
      `  расход $${r.usd.toFixed(2)}, модели ${JSON.stringify(r.models)}, медиана ${r.median === null ? "—" : `$${r.median.toFixed(2)}`} по ${r.comparable.length} задачам (${r.comparable.join(", ") || "—"})`];
    for (const [k, c] of Object.entries(r.criteria)) lines.push(`  ${LABELS[k]}: ${verdict(c)} (${c.note})`);
    return lines.join("\n");
  }).join("\n");
}
