import type { useAdSaleModalController } from "../../ad-sale-modal-controller";
import { isValidZonedDateTimeInput } from "@/lib/features/growth/telegram-ad-sales";
import type { useI18n } from "@/providers/i18n-provider";

/** The same form state as the classic window: the steps only draw it. */
export type NewSale = ReturnType<typeof useAdSaleModalController>;
type I18n = Pick<ReturnType<typeof useI18n>, "t" | "locale">;

export function counted({ t, locale }: I18n, noun: "channels" | "placements" | "deals", count: number) {
  const form = new Intl.PluralRules(locale).select(count);
  return t(`newSale.${noun}.${form === "one" || form === "few" || form === "many" ? form : "other"}`, { count });
}

/** "4 подписчика" / "5 подписчиков": the form follows the number, the digits keep the locale grouping. */
export function subscribers({ t, locale }: I18n, count: number) {
  const form = new Intl.PluralRules(locale).select(count);
  return t(`newSale.subscribers.${form === "one" || form === "few" || form === "many" ? form : "other"}`, { count: count.toLocaleString(locale) });
}

/** Why the price could not be counted; the request explains itself only in English. */
export const quoteProblem = ({ t, locale }: I18n, { quotePreview }: Pick<NewSale, "quotePreview">) =>
  quotePreview.errors.length && locale === "ru" ? t("newSale.problem.quote") : quotePreview.errors[0];

export const isDate = (date: string) => isValidZonedDateTimeInput(date, "12:00");

/** "Fri 25" for a chip or a summary; the date key is already workspace-local. */
export function dayLabel({ t, locale }: I18n, date: string, today: string) {
  if (date === today) return t("newSale.today");
  const at = new Date(`${date}T00:00:00Z`), near = date > today && date < shiftDay(today, 7);
  const part = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale === "ru" ? "ru-RU" : "en-GB", { ...options, timeZone: "UTC" }).format(at);
  const weekday = part({ weekday: "short" });
  return `${weekday[0].toUpperCase()}${weekday.slice(1)} ${part({ day: "numeric", ...(near ? {} : { month: "short" }) })}`;
}

export function shiftDay(date: string, days: number) {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}
