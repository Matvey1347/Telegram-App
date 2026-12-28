import { useMemo } from "react";
import dealCardEn from "@/i18n/locales/en/deal-card";
import { interpolateTranslation, type AppLocale, type TranslationValues } from "@/i18n/types";
import { useOptionalI18n } from "@/providers/i18n-provider";

export type DealTextKey = keyof typeof dealCardEn;
export type DealText = (key: DealTextKey, values?: TranslationValues) => string;

/** English text for places without the interface language, such as a test or a stored label. */
export const classicDealText: DealText = (key, values) => interpolateTranslation(dealCardEn[key], values);

/** Text of the deal card. Both designs follow the interface language (owner, 26.12.2026: every CRM text in Russian). */
export function useDealText(): { t: DealText; locale?: AppLocale } {
  const i18n = useOptionalI18n();
  const locale = i18n?.locale;
  const translate = i18n?.t;
  return useMemo(() => locale && translate ? { t: translate, locale } : { t: classicDealText }, [locale, translate]);
}
