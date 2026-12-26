"use client";

import { useIsV2 } from "@/components/layout/v2/section-tabs";
import en from "@/i18n/locales/en/bot-ads";
import { interpolateTranslation, type TranslationValues } from "@/i18n/types";
import { useOptionalI18n } from "@/providers/i18n-provider";

export type BotAdsTextKey = keyof typeof en;

const english = (key: BotAdsTextKey, values?: TranslationValues) => interpolateTranslation(en[key], values);

/** Texts of bot advertising: the interface language in v2, the former English in the classic design. */
export function useBotAdsText(): { say: typeof english; v2: boolean; locale?: string } {
  const v2 = useIsV2();
  const i18n = useOptionalI18n();
  return { say: (v2 && i18n?.t) || english, v2, locale: v2 ? i18n?.locale : undefined };
}
