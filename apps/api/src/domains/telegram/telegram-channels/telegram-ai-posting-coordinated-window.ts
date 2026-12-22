import { zonedDateTimeToUtc } from '../telegram-ad-sales/domain/timezone';

const DAY = 86_400_000;
const CADENCE = 20 * DAY;
export const COORDINATED_TIMEZONE = 'Europe/Kyiv';
const kyivDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: COORDINATED_TIMEZONE,
});
const midnight = (day: number) =>
  zonedDateTimeToUtc(
    new Date(day).toISOString().slice(0, 10),
    '00:00',
    COORDINATED_TIMEZONE,
  );

export function readCoordinatedAutopilot(raw?: string) {
  let value: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = raw ? (JSON.parse(raw) as unknown) : null;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
      value = parsed as Record<string, unknown>;
  } catch {
    // When the channel identity is unreadable, ordinary Autopilot may only place stock.
  }
  const { workspaceId, channelIds, firstRunOn, firstThrough } = value ?? {};
  const scope =
    typeof workspaceId === 'string' &&
    workspaceId.trim() === workspaceId &&
    workspaceId &&
    Array.isArray(channelIds) &&
    channelIds.length === 5 &&
    new Set(channelIds).size === 5 &&
    channelIds.every(
      (id): id is string =>
        typeof id === 'string' &&
        id.length > 0 &&
        id.trim() === id &&
        !id.includes(','),
    )
      ? { workspaceId, channelIds: [...channelIds].sort() }
      : null;
  const validDay = (day: unknown): day is string =>
    typeof day === 'string' &&
    /^20\d{2}-\d{2}-\d{2}$/.test(day) &&
    Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day;
  const dates =
    scope &&
    validDay(firstRunOn) &&
    validDay(firstThrough) &&
    Date.parse(firstThrough) >= Date.parse(firstRunOn) &&
    Date.parse(firstThrough) - Date.parse(firstRunOn) < 30 * DAY
      ? {
          firstDay: Date.parse(firstRunOn),
          firstThrough: Date.parse(firstThrough),
        }
      : null;
  return { scope, dates, forceStockOnly: Boolean(raw && !scope) };
}

export function coordinatedWindow(
  config: NonNullable<ReturnType<typeof readCoordinatedAutopilot>['dates']>,
  now: Date,
) {
  const elapsed = Date.parse(kyivDate.format(now)) - config.firstDay;
  const offset = Math.max(0, Math.floor(elapsed / CADENCE)) * CADENCE;
  return {
    start: midnight(config.firstDay + offset),
    end: midnight(config.firstThrough + offset + DAY),
    nextStart: midnight(config.firstDay + offset + CADENCE),
  };
}

export function coordinatedCoverage(end: Date, firstGap?: string) {
  const lastDay = firstGap
    ? Date.parse(kyivDate.format(new Date(firstGap))) - DAY
    : Date.parse(kyivDate.format(new Date(+end - 1)));
  return new Date(lastDay).toISOString().slice(0, 10);
}
