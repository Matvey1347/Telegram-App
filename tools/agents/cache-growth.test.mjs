import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cacheGrowth } from './cache-growth.mjs';
import { resetRatesForTests } from './pricing.mjs';

after(() => resetRatesForTests());
const bucket = (day, read, write = 200000, model = 'sample') => ({ day, model, unpricedRecords: 0, totals: { cachedInputTokens: read, cacheCreationTokens: write } });
const summary = (buckets) => ({ sinceDay: '2026-01-01', untilDay: '2026-01-05', readAt: '2026-01-05T12:00:00Z', buckets });

test('compares completed equal UTC windows and excludes the partial day', () => {
  resetRatesForTests({ sample: [0, 0, 0.000001, 0.000002] });
  const data = summary([bucket('2026-01-01', 500000), bucket('2026-01-02', 500000), bucket('2026-01-03', 1500000), bucket('2026-01-04', 1500000), bucket('2026-01-05', 9000000)]);
  const result = cacheGrowth(data);
  assert.equal(result.untilDay, '2026-01-04');
  assert.equal(result.daysPerPeriod, 2);
  assert.equal(result.models[0].readGrowthUsd, 2);
  assert.equal(result.models[0].warning, true);
  data.buckets[2].totals.cachedInputTokens = 600000;
  data.buckets[3].totals.cachedInputTokens = 600000;
  assert.ok(Math.abs(cacheGrowth(data).models[0].afterRead - 1.2) < 1e-9);
});

test('missing model days cannot establish idle time or growth', () => {
  resetRatesForTests({ sample: [0, 0, 1, 1] });
  const row = cacheGrowth(summary([bucket('2026-01-01', 1), bucket('2026-01-03', 9), bucket('2026-01-04', 9)])).models[0];
  assert.equal(row.coverage, 'insufficient');
  assert.equal(row.readGrowthUsd, null);
  assert.equal(row.warning, false);
});

test('unknown rates, unpriced records and missing token fields never yield a warning', () => {
  const data = summary(['01', '02', '03', '04'].map((day, i) => bucket(`2026-01-${day}`, i + 1)));
  for (const rates of [{}, { sample: [0, 0, 1, 0] }]) {
    resetRatesForTests(rates);
    const row = cacheGrowth(data).models[0];
    assert.equal(row.pricing, 'unknown');
    assert.equal(row.warning, false);
    assert.equal(row.readGrowthUsd, null);
  }
  resetRatesForTests({ sample: [0, 0, 1, 1] });
  data.buckets[0].unpricedRecords = 1;
  assert.equal(cacheGrowth(data).models[0].beforeRead, null);
  data.buckets[0].unpricedRecords = 0;
  delete data.buckets[0].totals.cacheCreationTokens;
  assert.equal(cacheGrowth(data).models[0].beforeWrite, null);
  assert.equal(cacheGrowth(data).models[0].warning, false);
});

test('missing or invalid unpriced counts make both costs unknown', () => {
  resetRatesForTests({ sample: [0, 0, 1, 1] });
  const data = summary(['01', '02', '03', '04'].map((day, i) => bucket(`2026-01-${day}`, i + 1)));
  for (const invalid of [undefined, null, NaN, -1, 0.5, 'x']) {
    data.buckets[0].unpricedRecords = invalid;
    const row = cacheGrowth(data).models[0];
    assert.equal(row.unpricedRecords, null);
    assert.equal(row.pricing, 'unknown');
    assert.equal(row.beforeRead, null);
    assert.equal(row.afterWrite, null);
    assert.equal(row.readGrowthUsd, null);
    assert.equal(row.warning, false);
  }
});

test('odd windows discard oldest day and invalid dates are rejected', () => {
  resetRatesForTests({ sample: [0, 0, 1, 1] });
  const data = summary([bucket('2026-01-02', 0), bucket('2026-01-03', 4)]);
  data.untilDay = '2026-01-03';
  const result = cacheGrowth(data);
  assert.equal(result.sinceDay, '2026-01-02');
  assert.equal(result.models[0].warning, false);
  assert.throws(() => cacheGrowth({ ...data, sinceDay: '2026-02-30' }));
});

test('CLI reports a safe category without the input path', () => {
  const secretPath = '/not-present/private-marker/usage.json';
  const result = spawnSync(process.execPath, ['tools/agents/cache-growth.mjs', secretPath], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /input-not-found/);
  assert.doesNotMatch(result.stderr, /private-marker|ENOENT/);
});
