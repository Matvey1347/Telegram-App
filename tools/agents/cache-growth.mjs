// Development-only diagnostic over T3's existing aggregated usage buckets.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadRates, normalizeModel, priceUsd } from './pricing.mjs';

export function cacheGrowth(summary) {
  const start = Date.parse(`${summary.sinceDay}T00:00:00Z`);
  const end = Date.parse(`${summary.untilDay}T00:00:00Z`);
  const days = Math.round((end - start) / 86400000) + 1;
  if (!Number.isFinite(days) || days < 2) throw new Error('Need at least two dated days');
  const half = Math.floor(days / 2);
  // Exclude the oldest day for odd-sized windows to keep both halves equal.
  const firstDay = days - 2 * half;
  const models = new Map();
  for (const bucket of summary.buckets ?? []) {
    const offset = Math.round((Date.parse(`${bucket.day}T00:00:00Z`) - start) / 86400000);
    if (!Number.isInteger(offset) || offset < firstDay || offset >= days) continue;
    const model = normalizeModel(bucket.model);
    const row = models.get(model) ?? { model, beforeRead: 0, afterRead: 0, beforeWrite: 0, afterWrite: 0, unpricedRecords: 0, rateKnown: !!loadRates()[model] };
    const side = offset < firstDay + half ? 'before' : 'after';
    row[`${side}Read`] += priceUsd(model, { cacheRead: bucket.totals?.cachedInputTokens ?? 0 });
    row[`${side}Write`] += priceUsd(model, { cacheWrite: bucket.totals?.cacheCreationTokens ?? 0 });
    row.unpricedRecords += bucket.unpricedRecords ?? 0;
    models.set(model, row);
  }
  return { daysPerPeriod: half, models: [...models.values()].map((row) => ({ ...row, readGrowthUsd: row.afterRead - row.beforeRead, warning: row.afterRead > row.beforeRead && row.beforeRead > 0 })).sort((a, b) => b.readGrowthUsd - a.readGrowthUsd) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const file = process.argv[2] ?? join(homedir(), '.t3', 'userdata', 'usage-summary-cache-v1.json');
    const entries = JSON.parse(readFileSync(file, 'utf8')).entries;
    const summary = entries?.[0]?.summary;
    if (!summary) throw new Error('No T3 summary available');
    console.log(JSON.stringify({ sinceDay: summary.sinceDay, untilDay: summary.untilDay, readAt: summary.readAt, ...cacheGrowth(summary) }, null, 2));
  } catch (error) { console.error(`Cache diagnostic failed: ${error.message}`); process.exitCode = 1; }
}
