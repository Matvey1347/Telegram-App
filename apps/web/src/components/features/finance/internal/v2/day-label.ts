import { formatDate } from "@/lib/date-format";

const DAY = 86_400_000;

/** "19 Dec"; the year only when it is not the current one. */
export function shortDate(value: string | Date, ru: boolean, timezone?: string, now = new Date()) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  const text = new Intl.DateTimeFormat(ru ? "ru-RU" : "en-GB", { day: "numeric", month: "short", timeZone: timezone })
    .format(date).replace(".", "");
  const year = (day: Date) => formatDate(day, "en", timezone).slice(-4);
  return year(date) === year(now) ? text : `${text} ${year(date)}`;
}

/** "today", "yesterday", then the date. */
export function dayLabel(value: string | Date, ru: boolean, timezone?: string, now = new Date()) {
  const day = (date: string | Date) => formatDate(date, "en", timezone);
  if (day(value) === day(now)) return ru ? "сегодня" : "today";
  if (day(value) === day(new Date(now.getTime() - DAY))) return ru ? "вчера" : "yesterday";
  return shortDate(value, ru, timezone, now);
}
