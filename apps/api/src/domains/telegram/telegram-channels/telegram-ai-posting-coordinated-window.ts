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
  if (!raw) return null;
  let value: Record<string, unknown> | null;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error('Invalid INTERNAL_AI_COORDINATED_AUTOPILOT configuration');
  }
  const { workspaceId, channelIds, firstRunOn, firstThrough } = value ?? {};
  const validDay = (day: unknown): day is string =>
    typeof day === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day;
  if (
    typeof workspaceId !== 'string' ||
    !workspaceId.trim() ||
    !Array.isArray(channelIds) ||
    channelIds.length !== 5 ||
    new Set(channelIds).size !== 5 ||
    channelIds.some(
      (id) => typeof id !== 'string' || !id.trim() || id.includes(','),
    ) ||
    !validDay(firstRunOn) ||
    !validDay(firstThrough) ||
    Date.parse(firstThrough) < Date.parse(firstRunOn) ||
    Date.parse(firstThrough) - Date.parse(firstRunOn) >= 30 * DAY
  )
    throw new Error('Invalid INTERNAL_AI_COORDINATED_AUTOPILOT configuration');
  return {
    workspaceId: workspaceId as string,
    channelIds: (channelIds as string[]).sort(),
    firstDay: Date.parse(firstRunOn),
    firstThrough: Date.parse(firstThrough),
  };
}

export function coordinatedWindow(
  config: NonNullable<ReturnType<typeof readCoordinatedAutopilot>>,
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
