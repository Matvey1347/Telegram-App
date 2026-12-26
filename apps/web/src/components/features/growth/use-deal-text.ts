import { useMemo } from "react";
import { useIsV2 } from "@/components/layout/v2/section-tabs";
import dealCardEn from "@/i18n/locales/en/deal-card";
import { interpolateTranslation, type AppLocale, type TranslationValues } from "@/i18n/types";
import { useOptionalI18n } from "@/providers/i18n-provider";

export type DealTextKey = keyof typeof dealCardEn;
export type DealText = (key: DealTextKey, values?: TranslationValues) => string;

/** The classic design's text, whatever the interface language is. */
export const classicDealText: DealText = (key, values) => interpolateTranslation(dealCardEn[key], values);

/**
 * Text of the deal card parts both designs share: v2 follows the interface language,
 * the classic design stays in English. `locale` is for dates and is empty in the classic design.
 */
export function useDealText(): { t: DealText; locale?: AppLocale } {
  const v2 = useIsV2();
  const i18n = useOptionalI18n();
  const locale = v2 ? i18n?.locale : undefined;
  const translate = i18n?.t;
  return useMemo(() => locale && translate ? { t: translate, locale } : { t: classicDealText }, [locale, translate]);
}
