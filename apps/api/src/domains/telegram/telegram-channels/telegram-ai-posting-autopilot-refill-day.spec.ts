import { autopilotRefillDay, nextAutopilotRunAt } from './telegram-ai-posting-autopilot-refill-day';

describe('Autopilot daily refill time', () => {
  it.each([
    ['winter', '2026-12-22T04:59:59.999Z', '2026-12-21', '2026-12-22T05:00:00.000Z'],
    ['at 07:00', '2026-12-22T05:00:00.000Z', '2026-12-22', '2026-12-23T05:00:00.000Z'],
    ['after local midnight', '2026-12-22T22:30:00.000Z', '2026-12-22', '2026-12-23T05:00:00.000Z'],
    ['the day before summer time', '2027-03-27T05:00:00.000Z', '2027-03-27', '2027-03-28T04:00:00.000Z'],
    ['the day before winter time', '2027-10-30T04:00:00.000Z', '2027-10-30', '2027-10-31T05:00:00.000Z'],
  ])('resolves the refill day and next 07:00 in Kyiv (%s)', (_name, now, day, next) => {
    expect(autopilotRefillDay(new Date(now))).toBe(day);
    expect(nextAutopilotRunAt(new Date(now), 24, new Date(now)).toISOString()).toBe(next);
  });

  it.each([
    ['keeps a short retry', '2026-12-22T06:00:00Z', 6, '2026-12-22T06:10:00Z', '2026-12-22T12:10:00.000Z'],
    ['caps a retry at 07:00', '2026-12-22T03:00:00Z', 6, '2026-12-22T03:10:00Z', '2026-12-22T05:00:00.000Z'],
    ['keeps 07:00 due when it passes during a run', '2026-12-22T04:50:00Z', 24, '2026-12-22T05:30:00Z', '2026-12-22T05:00:00.000Z'],
  ])('%s', (_name, startedAt, hours, now, next) => {
    expect(nextAutopilotRunAt(new Date(startedAt), hours, new Date(now)).toISOString()).toBe(next);
  });
});
