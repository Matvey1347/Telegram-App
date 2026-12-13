import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { cacheGrowth } from './cache-growth.mjs';
import { resetRatesForTests } from './pricing.mjs';

after(() => resetRatesForTests());
test('compares equal periods and measures a compact handoff scenario', () => {
  resetRatesForTests({ sample: [0, 0, 0.000001, 0.000002] });
  const bucket = (day, read, write = 0) => ({ day, model: 'sample', totals: { cachedInputTokens: read, cacheCreationTokens: write } });
  const base = { sinceDay: '2026-01-01', untilDay: '2026-01-04', buckets: [bucket('2026-01-01', 1000000, 100000), bucket('2026-01-03', 3000000, 200000)] };
  const before = cacheGrowth(base).models[0];
  assert.equal(before.readGrowthUsd, 2);
  assert.equal(before.warning, true);
  assert.ok(Math.abs(before.afterWrite - 0.4) < 1e-9);
  const compact = structuredClone(base);
  compact.buckets[1].totals.cachedInputTokens = 1200000;
  const after = cacheGrowth(compact).models[0];
  assert.ok(Math.abs((before.afterRead - after.afterRead) - 1.8) < 1e-9);
  assert.equal(after.afterWrite, before.afterWrite);
});
test('excludes the oldest day in odd windows and keeps missing prices explicit', () => {
  resetRatesForTests({});
  const result = cacheGrowth({ sinceDay: '2026-01-01', untilDay: '2026-01-03', buckets: [
    { day: '2026-01-01', model: 'missing', totals: { cachedInputTokens: 10 }, unpricedRecords: 5 },
    { day: '2026-01-03', model: 'missing', totals: { cachedInputTokens: 20 }, unpricedRecords: 2 },
  ] });
  assert.equal(result.daysPerPeriod, 1);
  assert.equal(result.models[0].unpricedRecords, 2);
  assert.equal(result.models[0].rateKnown, false);
  assert.equal(result.models[0].warning, false);
  assert.throws(() => cacheGrowth({ sinceDay: 'bad', untilDay: 'bad' }));
});
