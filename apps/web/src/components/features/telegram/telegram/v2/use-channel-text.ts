"use client";

import { useMemo } from "react";
import { currencyPresentation } from "@telegram-system/shared";
import { toDisplayMoney } from "@/lib/features/finance/money";
import { useFinanceDisplay } from "@/providers/finance-display-provider";
import channelsV2 from "@/i18n/locales/en/channels-v2";
import { interpolateTranslation, type TranslationValues } from "@/i18n/types";
import { useOptionalI18n } from "@/providers/i18n-provider";

type Forms = readonly [one: string, few: string, many: string];

/** Words and numbers of the v2 channel screens in the interface language. */
export function useChannelText() {
  const i18n = useOptionalI18n();
  const ru = i18n?.locale === "ru";
  const translate = i18n?.t;
  const rates = useFinanceDisplay().rates;
  return useMemo(() => {
    const locale = ru ? "ru-RU" : "en-US";
    /** A text of the catalog; new texts go there, not into `t`. */
    const say = (key: keyof typeof channelsV2, values?: TranslationValues) =>
      translate ? translate(key, values) : interpolateTranslation(channelsV2[key], values);
    const t = (russian: string, english: string) => (ru ? russian : english);
    const num = (value: number, digits = 0) => value.toLocaleString(locale, { maximumFractionDigits: digits });
    const signed = (value: number, digits = 0) =>
      `${value > 0 ? "+" : value < 0 ? "−" : ""}${num(Math.abs(value), digits)}`;
    const plural = (count: number, russian: Forms, english: readonly [one: string, many: string]) => {
      const rule = new Intl.PluralRules(locale).select(count);
      return ru ? russian[rule === "one" ? 0 : rule === "few" ? 1 : 2] : english[rule === "one" ? 0 : 1];
    };
    /** Totals are whole; prices keep cents when they have them. */
    const money = (value: number, currency: string, whole = false, cents = 2) => {
      const shown = toDisplayMoney(value, currency, rates);
      const digits = whole || Math.round(Math.abs(shown.amount) * 10 ** cents) % 10 ** cents === 0 ? 0 : cents;
      return `${shown.amount.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits })} ${currencyPresentation(shown.currency).symbol}`;
    };
    /** The price of a format on a channel card, rounded to a tenth as in the classic one. */
    const price = (value: number, currency: string) => money(value, currency, false, 1);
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
    const count = (value: number | null) => (value == null ? say("channelsV2.noData") : num(value));
    return { say, t, num, count, signed, plural, money, price, day, subscribers, channels, month };
  }, [ru, rates, translate]);
}

export type ChannelText = ReturnType<typeof useChannelText>;
