"use client";

import { useMemo } from "react";
import { currencyPresentation } from "@telegram-system/shared";
import { toDisplayMoney } from "@/lib/features/finance/money";
import { useFinanceDisplay } from "@/providers/finance-display-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";

type Forms = readonly [one: string, few: string, many: string];

/** Words and numbers of the v2 channel screens in the interface language. */
export function useChannelText() {
  const ru = useOptionalI18n()?.locale === "ru";
  const rates = useFinanceDisplay().rates;
  return useMemo(() => {
    const locale = ru ? "ru-RU" : "en-US";
    const t = (russian: string, english: string) => (ru ? russian : english);
    const num = (value: number, digits = 0) => value.toLocaleString(locale, { maximumFractionDigits: digits });
    const signed = (value: number, digits = 0) =>
      `${value > 0 ? "+" : value < 0 ? "−" : ""}${num(Math.abs(value), digits)}`;
    const plural = (count: number, russian: Forms, english: readonly [one: string, many: string]) => {
      const rule = new Intl.PluralRules(locale).select(count);
      return ru ? russian[rule === "one" ? 0 : rule === "few" ? 1 : 2] : english[rule === "one" ? 0 : 1];
    };
    /** Totals are whole; prices keep cents when they have them. */
    const money = (value: number, currency: string, whole = false) => {
      const shown = toDisplayMoney(value, currency, rates);
      const cents = !whole && Math.round(Math.abs(shown.amount) * 100) % 100 !== 0;
      const digits = { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 };
      return `${shown.amount.toLocaleString(locale, digits)} ${currencyPresentation(shown.currency).symbol}`;
    };
    /** The year is written only when the date is far enough to be misread. */
    const day = (iso: string) => {
      const date = new Date(iso);
      const far = Math.abs(date.getTime() - Date.now()) > 300 * 86_400_000;
      const parts = date.toLocaleDateString(locale, { day: "numeric", month: "short" }).replace(".", "");
      return far ? `${parts} ${date.getFullYear()}` : parts;
    };
    const subscribers = (count: number) => plural(count, ["подписчик", "подписчика", "подписчиков"], ["subscriber", "subscribers"]);
    const channels = (count: number) => `${num(count)} ${plural(count, ["канал", "канала", "каналов"], ["channel", "channels"])}`;
    const month = (change: number) => `${signed(change)} ${t("за 30 дней", "in 30 days")}`;
    const count = (value: number | null) => (value == null ? t("нет данных", "no data") : num(value));
    return { t, num, count, signed, plural, money, day, subscribers, channels, month };
  }, [ru, rates]);
}

export type ChannelText = ReturnType<typeof useChannelText>;
