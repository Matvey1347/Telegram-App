// Development-only diagnostic over T3's existing aggregated usage buckets.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadRates, normalizeModel } from './pricing.mjs';

const DAY = 86400000;
function dayTime(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day ?? '')) return NaN;
  const time = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === day ? time : NaN;
}

export function cacheGrowth(summary, now = new Date()) {
  const start = dayTime(summary.sinceDay);
  const requestedEnd = dayTime(summary.untilDay);
  const observed = Date.parse(summary.readAt ?? now.toISOString());
  if (![start, requestedEnd, observed].every(Number.isFinite) || requestedEnd < start) throw new Error('Invalid period');
  // The day containing the snapshot is never a completed UTC day.
  const end = Math.min(requestedEnd, Math.floor(observed / DAY) * DAY - DAY);
  const days = Math.floor((end - start) / DAY) + 1;
  if (days < 2) throw new Error('Insufficient period');
  const half = Math.floor(days / 2);
  const windowStart = end - (2 * half - 1) * DAY;
  const models = new Map();
  for (const bucket of summary.buckets ?? []) {
    const time = dayTime(bucket.day);
    if (!Number.isFinite(time) || time < windowStart || time > end) continue;
    const model = normalizeModel(bucket.model);
    const row = models.get(model) ?? { model, beforeDays: new Set(), afterDays: new Set(), beforeReadTokens: 0, afterReadTokens: 0, beforeWriteTokens: 0, afterWriteTokens: 0, readComplete: true, writeComplete: true, unpricedRecords: 0 };
    const side = time < windowStart + half * DAY ? 'before' : 'after';
    row[`${side}Days`].add(time);
    for (const [kind, field] of [['Read', 'cachedInputTokens'], ['Write', 'cacheCreationTokens']]) {
      const value = bucket.totals?.[field];
      if (!Number.isFinite(value) || value < 0) row[`${kind.toLowerCase()}Complete`] = false;
      else row[`${side}${kind}Tokens`] += value;
    }
    if (!Number.isSafeInteger(bucket.unpricedRecords) || bucket.unpricedRecords < 0) {
      row.unpricedRecords = null;
    } else if (row.unpricedRecords !== null) {
      row.unpricedRecords += bucket.unpricedRecords;
    }
    models.set(model, row);
  }
  const rows = [...models.values()].map((row) => {
    const rate = loadRates()[row.model];
    const coverage = row.beforeDays.size === half && row.afterDays.size === half ? 'complete' : 'insufficient';
    const readKnown = row.readComplete && Number.isFinite(rate?.[2]) && rate[2] > 0 && row.unpricedRecords === 0;
    const writeKnown = row.writeComplete && Number.isFinite(rate?.[3]) && rate[3] > 0 && row.unpricedRecords === 0;
    const beforeRead = readKnown ? row.beforeReadTokens * rate[2] : null;
    const afterRead = readKnown ? row.afterReadTokens * rate[2] : null;
    const comparable = coverage === 'complete' && readKnown && writeKnown;
    return {
      model: row.model, coverage, pricing: readKnown && writeKnown ? 'complete' : 'unknown',
      beforeRead, afterRead,
      beforeWrite: writeKnown ? row.beforeWriteTokens * rate[3] : null,
      afterWrite: writeKnown ? row.afterWriteTokens * rate[3] : null,
      unpricedRecords: row.unpricedRecords,
      readGrowthUsd: comparable ? afterRead - beforeRead : null,
      warning: comparable && beforeRead > 0 ? afterRead > beforeRead : false,
    };
  });
  return { sinceDay: new Date(windowStart).toISOString().slice(0, 10), untilDay: new Date(end).toISOString().slice(0, 10), daysPerPeriod: half, models: rows };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const file = process.argv[2] ?? join(homedir(), '.t3', 'userdata', 'usage-summary-cache-v1.json');
    const summary = JSON.parse(readFileSync(file, 'utf8')).entries?.[0]?.summary;
    if (!summary) throw new Error('Missing summary');
    console.log(JSON.stringify(cacheGrowth(summary), null, 2));
  } catch (error) {
    const category = error?.code === 'ENOENT' ? 'input-not-found' : error instanceof SyntaxError ? 'invalid-json' : 'invalid-or-unavailable-input';
    console.error(`Cache diagnostic failed: ${category}`);
    process.exitCode = 1;
  }
}
