import {
  publicationScheduleLocalDateFormatter,
  publicationScheduleLocalDateParts,
} from './telegram-publication-schedule-times';

const seasons = ['winter', 'spring', 'summer', 'autumn'] as const;
const months = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
type Season = (typeof seasons)[number];

/** When an automatic draft may go out. Saved with it as `modelUsage.dateWindow`; a draft without one fits any day. */
export type TelegramAiPostingDateWindow =
  /** Written for `month` (1-12), but may take any slot of the same season. */
  | { season: Season; month: number }
  /** A holiday post: only this local day, YYYY-MM-DD. */
  | { date: string; occasion: string };
export type TelegramAiPostingHoliday = Extract<
  TelegramAiPostingDateWindow,
  { date: string }
>;

const monthOf = (day: string) => Number(day.slice(5, 7));
const seasonOf = (month: number): Season =>
  seasons[Math.floor((month % 12) / 3)];

export function seasonWindow(day: string): TelegramAiPostingDateWindow {
  return { season: seasonOf(monthOf(day)), month: monthOf(day) };
}

export const isHolidayWindow = (
  window: TelegramAiPostingDateWindow | undefined,
): window is TelegramAiPostingHoliday => Boolean(window && 'date' in window);

export function readDateWindow(
  value: unknown,
): TelegramAiPostingDateWindow | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { date, occasion, month } = value as Record<string, unknown>;
  if (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(date))
    return {
      date,
      occasion: typeof occasion === 'string' ? occasion.slice(0, 120) : '',
    };
  return typeof month === 'number' &&
    Number.isInteger(month) &&
    month >= 1 &&
    month <= 12
    ? { season: seasonOf(month), month }
    : undefined;
}

export const draftDateWindow = (modelUsage: unknown) =>
  readDateWindow(
    (modelUsage as { dateWindow?: unknown } | null | undefined)?.dateWindow,
  );

export function fitsDateWindow(
  window: TelegramAiPostingDateWindow | undefined,
  day: string,
) {
  if (!window) return true;
  return isHolidayWindow(window)
    ? window.date === day
    : window.season === seasonOf(monthOf(day));
}

/** YYYY-MM-DD of an instant on the channel's clock. */
export function slotLocalDay(at: string | Date, timezone: string) {
  const { year, month, day } = publicationScheduleLocalDateParts(
    new Date(at),
    publicationScheduleLocalDateFormatter(timezone),
  );
  return new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
}

/**
 * Seasons for `amount` new drafts: the first future posts the stock cannot cover, first in the
 * open slots, then day by day after the filled horizon.
 */
export function seasonTargets(input: {
  openDays: string[];
  /** The first day after the horizon. */
  nextDay: string;
  perDay: number;
  stock: (TelegramAiPostingDateWindow | undefined)[];
  amount: number;
}) {
  const left = new Map<Season | undefined, number>();
  for (const window of input.stock)
    if (!isHolidayWindow(window))
      left.set(window?.season, (left.get(window?.season) ?? 0) + 1);
  const targets: TelegramAiPostingDateWindow[] = [];
  const perDay = Math.max(1, input.perDay);
  for (let index = 0; targets.length < input.amount; index++) {
    const beyond = index - input.openDays.length;
    const day =
      input.openDays[index] ??
      new Date(
        Date.parse(input.nextDay) + Math.floor(beyond / perDay) * 86_400_000,
      )
        .toISOString()
        .slice(0, 10);
    const season = seasonOf(monthOf(day));
    const taken = left.get(season) ? season : undefined;
    const ready = left.get(taken) ?? 0;
    if (ready) left.set(taken, ready - 1);
    else targets.push(seasonWindow(day));
  }
  return targets;
}

export const holidayTopic = ({ occasion, date }: TelegramAiPostingHoliday) =>
  `Привітання зі святом: ${occasion} (${date})`;

const overrides =
  'overrides the channel description, calendar, rubric, style and examples';

/** Replaces the evergreen rule for a draft with a window: in the text, its review and its picture. */
export function telegramAiPostingDateRule(window: TelegramAiPostingDateWindow) {
  if (isHolidayWindow(window)) {
    const { season } = seasonWindow(window.date) as { season: Season };
    return {
      text: `OCCASION RULE (${overrides}): the post goes out exactly on ${window.date}, ${window.occasion} in Ukraine. Greet the readers on this occasion in the channel's own voice. The whole post is about this occasion; keep national and memorial days respectful. Never mention another holiday, a current event, the numeric date, the year, "tomorrow" or "yesterday".`,
      image: `The picture belongs to ${window.occasion} in Ukraine; anything outdoors shows ${season}. Show no symbols of another holiday, no other season, no calendars and no printed dates.`,
    };
  }
  const month = months[window.month - 1];
  return {
    text: `SEASON RULE (${overrides}): the post goes out in ${month}, when it is ${window.season} in Ukraine. Nature, weather, clothes and food, if any, must belong to ${window.season}; never mention or imply another season, even if an example does. The day is unknown: never name the month, a weekday, a date, a year, a holiday or a current event. Greetings by time of day stay welcome.`,
    image: `The picture goes out in ${month}: nature, weather and clothes, if any, show the Ukrainian ${window.season} as it looks in ${month}. Show no sign of another season, no holiday decorations, calendars or dates.`,
  };
}

/** For the topic plan, which covers several drafts at once. */
export function telegramAiPostingSeasonPlanRule(
  windows: readonly TelegramAiPostingDateWindow[],
) {
  const list = windows
    .map(
      (window, index) =>
        `${index + 1}: ${isHolidayWindow(window) ? window.occasion : `${months[window.month - 1]} (${window.season})`}`,
    )
    .join('; ');
  return `SEASON RULE (${overrides}): the posts go out in these months, in topic order: ${list}. Each topic must suit its own season in Ukraine and never another one. The day is unknown: no topic may depend on a weekday, a date, a holiday or a current event.`;
}
