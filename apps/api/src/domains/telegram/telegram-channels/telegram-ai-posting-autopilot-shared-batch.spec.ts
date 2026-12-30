import { usesAutopilotStockOnly } from './telegram-ai-posting-autopilot-policy';
import {
  isAutopilotSharedBatch,
  sharedBatchCoveredThrough,
  sharedBatchWindow,
} from './telegram-ai-posting-autopilot-shared-batch';

describe('shared autopilot batch window', () => {
  const configuration = { autopilotSharedBatch: { firstRunOn: '2027-01-08', firstThrough: '2027-01-30' } };
  const at = (now: string) => sharedBatchWindow('ws', configuration, new Date(now))!;

  it.each([
    // Not started yet: the first batch is announced.
    ['2026-12-30T10:00:00Z', '2027-01-07T22:00:00.000Z', '2027-01-30', '2027-01-30T22:00:00.000Z'],
    // The last minute of the first batch in Kyiv, then the second one.
    ['2027-01-27T21:59:00Z', '2027-01-07T22:00:00.000Z', '2027-01-30', '2027-01-30T22:00:00.000Z'],
    ['2027-01-27T22:00:00Z', '2027-01-27T22:00:00.000Z', '2027-02-19', '2027-02-19T22:00:00.000Z'],
    // Summer time starts on 28 March 2027 in Kyiv.
    ['2027-03-29T10:00:00Z', '2027-03-28T21:00:00.000Z', '2027-04-20', '2027-04-20T21:00:00.000Z'],
  ])('at %s the batch starts at %s and covers %s', (now, start, through, end) => {
    const window = at(now);
    expect([window.start.toISOString(), window.through, window.end.toISOString()]).toEqual([start, through, end]);
  });

  it('keeps one key within a batch and another for the next one', () => {
    expect(at('2027-01-08T10:00:00Z').key).toBe(at('2027-01-20T10:00:00Z').key);
    expect(at('2027-01-28T10:00:00Z').key).not.toBe(at('2027-01-20T10:00:00Z').key);
  });

  it('measures coverage up to the Kyiv day before the first open slot', () => {
    const run = { end: at('2027-01-08T10:00:00Z').end, through: '2027-01-30', triedPostIds: [] };
    expect(sharedBatchCoveredThrough(run)).toBe('2027-01-30');
    // 23:30 UTC is already the next day in Kyiv.
    expect(sharedBatchCoveredThrough(run, '2027-01-14T23:30:00Z')).toBe('2027-01-14');
  });

  it.each([
    [{ firstRunOn: '2027-01-08', firstThrough: '2027-01-30' }, true],
    [{ firstRunOn: '2027-01-30', firstThrough: '2027-01-08' }, false],
    [{ firstRunOn: '2027-01-08', firstThrough: '2027-03-08' }, false],
    [{ firstRunOn: '2027-02-30', firstThrough: '2027-03-08' }, false],
    [{ firstRunOn: '2027-01-08' }, false],
    ['2027-01-08', false],
  ])('%p is a valid batch: %p, and never allows paid generation', (autopilotSharedBatch, valid) => {
    expect(isAutopilotSharedBatch(autopilotSharedBatch)).toBe(valid);
    expect(usesAutopilotStockOnly({ autopilotSharedBatch })).toBe(true);
  });
});
