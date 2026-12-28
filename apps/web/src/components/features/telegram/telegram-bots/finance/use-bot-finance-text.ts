"use client";

import { useIsV2 } from "@/components/layout/v2/section-tabs";
import en from "@/i18n/locales/en/bot-finance";
import { interpolateTranslation, type TranslationValues } from "@/i18n/types";
import { useOptionalI18n } from "@/providers/i18n-provider";

const english = (key: keyof typeof en, values?: TranslationValues) => interpolateTranslation(en[key], values);

/** Texts of the Groshly billing sections: the interface language in both designs. */
export function useBotFinanceText(): { say: typeof english; v2: boolean; locale?: string } {
  const v2 = useIsV2();
  const i18n = useOptionalI18n();
  return { say: i18n?.t ?? english, v2, locale: i18n?.locale };
}
