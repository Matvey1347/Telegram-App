import { readFileSync } from "node:fs";
import { join } from "node:path";
import { normalizeModel } from "./pricing.mjs";

const DAY = 86_400_000;
const date = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value));

// T3's dated model buckets are the only source used for the comparison. T3 keeps
// only the periods its usage page was opened with, so without a 90-day report the
// longest one is compared, and the result carries the dates it really covers.
const FULL_DAYS = 90, MIN_DAYS = 7;
export const periodDays = ({ sinceDay, untilDay }) => Math.round((Date.parse(untilDay) - Date.parse(sinceDay)) / DAY) + 1;
export function readT3Period(home) {
  try {
    const data = JSON.parse(readFileSync(join(home, ".t3", "userdata", "usage-summary-cache-v1.json"), "utf8"));
    const summaries = (data.entries ?? []).map((entry) => entry.summary).filter((s) =>
      date(s?.sinceDay) && date(s?.untilDay) && periodDays(s) >= MIN_DAYS &&
      typeof s.readAt === "string" && Array.isArray(s.buckets) && s.buckets.every((bucket) => date(bucket.day)));
    const covered = (s) => Math.min(FULL_DAYS, periodDays(s));
    const summary = summaries.sort((a, b) => covered(b) - covered(a) || b.readAt.localeCompare(a.readAt))[0];
    if (!summary) return null;
    const sinceDay = new Date(Date.parse(summary.untilDay) - (covered(summary) - 1) * DAY).toISOString().slice(0, 10);
    return { sinceDay, untilDay: summary.untilDay, readAt: summary.readAt, timeZone: summary.timeZone || "UTC",
      buckets: summary.buckets.filter((bucket) => bucket.day >= sinceDay && bucket.day <= summary.untilDay) };
  } catch { return null; }
}

export function reconcileDaily(rows, t3) {
  if (!t3) return null;
  const models = Object.create(null);
  const get = (model) => (models[model] ??= { localUsd: 0, t3Usd: null, tokens: 0, missingUsd: 0, excessUsd: 0 });
  for (const bucket of t3.buckets) {
    const row = get(normalizeModel(bucket.model));
    row.t3Usd = (row.t3Usd ?? 0) + (bucket.costUsd ?? 0);
    row.unpricedTokens = (row.unpricedTokens ?? 0) + (bucket.unpricedTokens ?? 0);
    const total = bucket.totals ?? {};
    row.t3Tokens = (row.t3Tokens ?? 0) + (total.uncachedInputTokens ?? 0) + (total.cachedInputTokens ?? 0) + (total.cacheCreationTokens ?? 0) + (total.outputTokens ?? 0);
    if (bucket.unpricedRecords > 0) row.priceStatus = "unknown";
  }
  const result = { sinceDay: t3.sinceDay, untilDay: t3.untilDay, timeZone: t3.timeZone, readAt: t3.readAt,
    tasksUsd: 0, coordinationUsd: 0, unassignedUsd: 0, otherUsd: 0, undatedUsd: 0, undated: [], uncertainTokens: 0, incomplete: false, missingUsd: 0, excessUsd: 0, totalUsd: 0, byTask: Object.create(null), models };
  const cutoff = Date.parse(t3.readAt);
  let cutoffDay;
  try { cutoffDay = new Intl.DateTimeFormat("en-CA", { timeZone: t3.timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(cutoff)); } catch { cutoffDay = null; }
  const uncertain = (entry) => {
    result.incomplete = true;
    get(entry.model).uncertain = true;
    result.undated.push({ day: null, task: entry.task, model: entry.model, tokens: entry.tokens, usd: entry.usd, priceStatus: entry.priceStatus, certain: false });
  };
  for (const entry of rows) {
    if (entry.kind === "undated") {
      if (entry.toDay < t3.sinceDay || (entry.fromDay && entry.fromDay > t3.untilDay)) continue;
      if (entry.fromAt && Date.parse(entry.fromAt) > cutoff) continue;
      const certain = entry.fromDay && entry.fromDay >= t3.sinceDay && entry.toDay <= t3.untilDay && entry.toAt && Date.parse(entry.toAt) <= cutoff;
      result.undated.push({ day: null, task: entry.task, model: entry.model, tokens: entry.tokens, usd: entry.usd, priceStatus: entry.priceStatus, certain: Boolean(certain) });
      if (!certain) { result.incomplete = true; get(entry.model).uncertain = true; continue; }
      result.undatedUsd += entry.usd ?? 0;
      const row = get(entry.model);
      row.localUsd += entry.usd ?? 0; row.tokens += entry.tokens ?? 0;
      if (entry.priceStatus === "unknown") row.priceStatus = "unknown";
      continue;
    }
    if (entry.day < t3.sinceDay || entry.day > t3.untilDay) continue;
    if (entry.at && Date.parse(entry.at) > cutoff) continue;
    if (!entry.at) {
      if (entry.fromAt && Date.parse(entry.fromAt) > cutoff) continue;
      if ((entry.toAt && Date.parse(entry.toAt) > cutoff) || (!entry.toAt && (!cutoffDay || entry.day >= cutoffDay))) { uncertain(entry); continue; }
    }
    const row = get(entry.model);
    row.localUsd += entry.usd ?? 0;
    row.tokens += entry.tokens ?? 0;
    if (entry.identityUncertain) { row.uncertain = true; result.incomplete = true; result.uncertainTokens += entry.tokens ?? 0; }
    if (entry.priceStatus === "unknown") row.priceStatus = "unknown";
    const bucket = entry.task != null ? "tasksUsd" : entry.role === "other" ? "otherUsd" : entry.role === "unassigned-dev" ? "unassignedUsd" : "coordinationUsd";
    result[bucket] += entry.usd ?? 0;
    if (entry.task != null) {
      const task = (result.byTask[entry.task] ??= { usd: 0, tokens: 0, models: Object.create(null) });
      task.usd += entry.usd ?? 0;
      task.tokens += entry.tokens ?? 0;
      const taskModel = (task.models[entry.model] ??= { usd: 0, tokens: 0 });
      taskModel.usd += entry.usd ?? 0;
      taskModel.tokens += entry.tokens ?? 0;
      if (entry.priceStatus === "unknown") taskModel.priceStatus = "unknown";
    }
  }
  for (const row of Object.values(models)) {
    if (row.t3Usd == null || row.uncertain) continue;
    const difference = row.t3Usd - row.localUsd;
    row.missingUsd = difference >= 0.005 ? difference : 0;
    row.excessUsd = difference <= -0.005 ? -difference : 0;
    result.missingUsd += row.missingUsd;
    result.excessUsd += row.excessUsd;
  }
  result.t3TotalUsd = Object.values(models).reduce((sum, row) => sum + (row.t3Usd ?? 0), 0);
  result.totalUsd = result.tasksUsd + result.coordinationUsd + result.unassignedUsd + result.otherUsd + result.undatedUsd + result.missingUsd;
  return result;
}
