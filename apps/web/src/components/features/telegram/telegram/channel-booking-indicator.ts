import type { TelegramPendingJoinRequestsCount } from "@telegram-system/shared";
import { interpolateTranslation } from "@/i18n/types";
import type { UiText } from "@/i18n/ui-text";

export type ChannelBookingSchedule = {
  futureScheduledTotal: number;
  draftTotal?: number;
  pendingJoinRequests?: TelegramPendingJoinRequestsCount;
  lastScheduledAt: string | null;
  nextAvailableDate?: string | null;
  bookedThroughDate?: string | null;
};

const ENGLISH = { tx: (source, values) => interpolateTranslation(source, values), locale: "en-US" } satisfies { tx: UiText; locale: string };

const DAY_MS = 24 * 60 * 60 * 1000;

function calendarDayNumber(value: Date) {
  return Date.UTC(value.getFullYear(), value.getMonth(), value.getDate());
}

function calendarDate(value?: string | null) {
  const match = value?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match
    ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
    : null;
}

export function getChannelBookingIndicator(
  schedule?: ChannelBookingSchedule,
  now = new Date(),
) {
  const nextAvailableDate = calendarDate(schedule?.nextAvailableDate);
  const bookedThroughDate = calendarDate(schedule?.bookedThroughDate);
  const lastScheduledAt = schedule?.lastScheduledAt
    ? new Date(schedule.lastScheduledAt)
    : null;
  const validLastScheduledAt =
    lastScheduledAt && !Number.isNaN(lastScheduledAt.getTime())
      ? lastScheduledAt
      : null;
  const date = (value: Date) =>
    value.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  if (nextAvailableDate) {
    const occupiedThrough =
      bookedThroughDate ??
      (validLastScheduledAt &&
      calendarDayNumber(validLastScheduledAt) <= calendarDayNumber(now)
        ? validLastScheduledAt
        : null);
    const daysAhead = Math.max(
      0,
      Math.round(
        (calendarDayNumber(nextAvailableDate) - calendarDayNumber(now)) /
          DAY_MS,
      ),
    );
    return {
      label: occupiedThrough
        ? `Booked to ${date(occupiedThrough)} · write for ${date(nextAvailableDate)}`
        : `⚠️ Free ${date(nextAvailableDate)} · write now`,
      compactLabel: occupiedThrough
        ? date(occupiedThrough)
        : `Free ${date(nextAvailableDate)}`,
      tone:
        daysAhead <= 3
          ? "text-rose-300"
          : daysAhead <= 7
            ? "text-amber-300"
            : "text-neutral-500",
      daysAhead,
    };
  }
  if (!validLastScheduledAt) {
    return {
      label: "⚠️ Free today",
      compactLabel: "Free today",
      tone: "text-rose-300",
      daysAhead: 0,
    };
  }

  const daysAhead = Math.max(
    0,
    Math.round(
      (calendarDayNumber(validLastScheduledAt) - calendarDayNumber(now)) /
        DAY_MS,
    ),
  );
  const writeFrom = new Date(validLastScheduledAt);
  writeFrom.setDate(writeFrom.getDate() + 1);
  return {
    label: `Booked to ${date(validLastScheduledAt)} · write from ${date(writeFrom)}`,
    compactLabel: date(validLastScheduledAt),
    tone:
      daysAhead <= 3
        ? "text-rose-300"
        : daysAhead <= 7
          ? "text-amber-300"
          : "text-neutral-500",
    daysAhead,
  };
}

/**
 * The card's calendar value is a content horizon, not a sales-availability
 * recommendation. A gap tomorrow must not hide content that is already
 * planned for a later date.
 */
export function getChannelContentHorizonIndicator(
  schedule?: ChannelBookingSchedule,
  now = new Date(),
  { tx, locale }: { tx: UiText; locale: string } = ENGLISH,
) {
  const lastScheduledAt = schedule?.lastScheduledAt
    ? new Date(schedule.lastScheduledAt)
    : null;
  const validLastScheduledAt =
    lastScheduledAt && !Number.isNaN(lastScheduledAt.getTime())
      ? lastScheduledAt
      : null;
  const date = (value: Date) =>
    value.toLocaleDateString(locale, { month: "short", day: "numeric" });
  if (!validLastScheduledAt) {
    return {
      label: tx("⚠️ No planned content"),
      compactLabel: tx("Free today"),
      tone: "text-rose-300",
      daysAhead: 0,
    };
  }
  const daysAhead = Math.max(
    0,
    Math.round(
      (calendarDayNumber(validLastScheduledAt) - calendarDayNumber(now)) /
        DAY_MS,
    ),
  );
  return {
    label: tx("Content planned through {date}", { date: date(validLastScheduledAt) }),
    compactLabel: date(validLastScheduledAt),
    tone:
      daysAhead <= 3
        ? "text-rose-300"
        : daysAhead <= 7
          ? "text-amber-300"
          : "text-neutral-500",
    daysAhead,
  };
}
