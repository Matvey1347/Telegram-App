"use client";

import en from "@/i18n/locales/en/bots-v2";
import { interpolateTranslation, type TranslationValues } from "@/i18n/types";
import { useOptionalI18n } from "@/providers/i18n-provider";

export type BotTextKey = keyof typeof en;

const english = (key: BotTextKey, values?: TranslationValues) => interpolateTranslation(en[key], values);

/** Texts of the v2 bots page in the interface language. */
export function useBotText(): typeof english {
  return useOptionalI18n()?.t ?? english;
}
