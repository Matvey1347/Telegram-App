"use client";

import { useMemo } from "react";
import channelWindows from "@/i18n/locales/en/channel-windows";
import { interpolateTranslation, type TranslationValues } from "@/i18n/types";
import { useAppearance } from "@/providers/appearance-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";

export type WindowTextKey = keyof typeof channelWindows;

const english = (key: WindowTextKey, values?: TranslationValues) => interpolateTranslation(channelWindows[key], values);

/**
 * Texts of the channel windows (statistics, traffic sources, settings), which both designs share.
 * Both speak the interface language; without a language provider the texts are English.
 */
export function useWindowText() {
  const v2 = useAppearance().appearance.design === "v2";
  const i18n = useOptionalI18n();
  const t = i18n?.t;
  const interfaceLocale = i18n?.locale;
  return useMemo(() => {
    const translated = t && interfaceLocale;
    return {
      v2,
      say: translated ? (key: WindowTextKey, values?: TranslationValues) => t(key, values) : english,
      /** For numbers and dates; without a language provider they are left to the browser. */
      locale: translated ? (interfaceLocale === "ru" ? "ru-RU" : "en-US") : undefined,
    };
  }, [v2, t, interfaceLocale]);
}

export type WindowText = ReturnType<typeof useWindowText>;
