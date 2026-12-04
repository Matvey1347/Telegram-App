import {
  dashboardRecognitionRange,
  dashboardWallClock,
} from './dashboard-ad-sale-recognition';

const DAY = 86_400_000;

export type ComparisonRange = { from: Date; to: Date; partial?: boolean };
const day = (date: Date) => date.toISOString().slice(0, 10);
export function comparisonDate(date: Date) {
  return day(date);
}

function parse(value: string | undefined, fallback: Date) {
  if (!value) return fallback;
  const date = new Date(value + 'T00:00:00.000Z');
  return Number.isNaN(date.getTime()) || day(date) !== value ? fallback : date;
}

export function requestedComparisonRange(
  input: { dateFrom?: string; dateTo?: string },
  now = new Date(),
) {
  const today = parse(day(now), now);
  const start = parse(
    input.dateFrom,
    new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)),
  );
  const finish = parse(input.dateTo, today);
  return {
    from: new Date(Math.min(start.getTime(), finish.getTime())),
    to: new Date(Math.max(start.getTime(), finish.getTime()) + DAY - 1),
  };
}

export function comparisonRanges(
  input: { dateFrom?: string; dateTo?: string },
  now = new Date(),
) {
  const selected = requestedComparisonRange(input, now);
  const duration = +selected.to - +selected.from + 1;
  const partial = selected.to > now;
  if (!partial)
    return [0, 1, 2].map((index) => ({
      from: new Date(+selected.from - index * duration),
      to: new Date(+selected.to - index * duration),
    }));
  const monthEnd = new Date(
    Date.UTC(
      selected.from.getUTCFullYear(),
      selected.from.getUTCMonth() + 1,
      1,
    ) - 1,
  );
  const isCalendarMonth =
    selected.from.getUTCDate() === 1 && +selected.to === +monthEnd;
  const anchors = [0, 1, 2].map((index) =>
    isCalendarMonth
      ? new Date(
          Date.UTC(
            selected.from.getUTCFullYear(),
            selected.from.getUTCMonth() - index,
            1,
          ),
        )
      : new Date(+selected.from - index * duration),
  );
  const available = Math.max(0, +now - +selected.from + 1);
  const commonCapacity = isCalendarMonth
    ? Math.min(
        ...anchors.map(
          (from) =>
            Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1) - +from,
        ),
      )
    : duration;
  const elapsed = Math.min(available, commonCapacity);
  return anchors.map((from) => ({
    from,
    to: new Date(+from + elapsed - 1),
    partial: true,
  }));
}

/** Calendar cohorts use workspace day markers, but timestamp SQL uses actual UTC
 * instants. If the end is now, preserve the exact instant in a repeated DST hour. */
export function comparisonInstantRange(
  range: ComparisonRange,
  timezone: string,
  now: Date,
) {
  const instant = dashboardRecognitionRange(range.from, range.to, timezone);
  return {
    from: instant.gte,
    to: +range.to === +dashboardWallClock(now, timezone) ? now : instant.lte,
  };
}

/** Native daily graphs cannot compare a partial last day to a completed day. */
export function completedComparisonEnd(range: ComparisonRange, now: Date) {
  const end = range.to < now ? range.to : now;
  const dayStart = parse(day(end), end);
  return +end === +dayStart + DAY - 1 ? end : new Date(+dayStart - 1);
}

export function comparisonMonthRanges(earliest: Date | null, now = new Date()) {
  if (!earliest) return [];
  const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const beginning = new Date(
    Date.UTC(earliest.getUTCFullYear(), earliest.getUTCMonth(), 1),
  );
  const ranges: ComparisonRange[] = [];
  for (let offset = 0; offset < 12; offset++) {
    const from = new Date(
      Date.UTC(month.getUTCFullYear(), month.getUTCMonth() - offset, 1),
    );
    if (from < beginning) break;
    const end = new Date(
      Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1) - 1,
    );
    ranges.push({ from, to: end < now ? end : now });
  }
  return ranges;
}
