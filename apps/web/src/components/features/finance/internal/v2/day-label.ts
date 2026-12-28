import { formatDate } from "@/lib/date-format";
import type { useI18n } from "@/providers/i18n-provider";

type MoneyText = Pick<ReturnType<typeof useI18n>, "t" | "locale">;

/** "19 Dec"; the year only when it is not the current one. */
export function shortDate(value: string | Date, ru: boolean, timezone?: string, now = new Date()) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  const text = new Intl.DateTimeFormat(ru ? "ru-RU" : "en-GB", { day: "numeric", month: "short", timeZone: timezone })
    .format(date).replace(".", "");
  const year = (day: Date) => formatDate(day, "en", timezone).slice(-4);
  return year(date) === year(now) ? text : `${text} ${year(date)}`;
}

const DAY = 86_400_000;

/** "today", "yesterday" by the calendar of the timezone, then the date. A day with a clock change is not 24 hours long. */
export function dayLabel(value: string | Date, { t, locale }: MoneyText, timezone?: string, now = new Date()) {
  // DD/MM/YYYY of the local calendar, as a day number.
  const day = (date: string | Date) => {
    const [d, m, y] = formatDate(date, "en", timezone).split("/").map(Number);
    return Date.UTC(y, m - 1, d) / DAY;
  };
  const ago = day(now) - day(value);
  return ago === 0 ? t("money.today") : ago === 1 ? t("money.yesterday") : shortDate(value, locale === "ru", timezone, now);
}
