"use client";

import { createContext, useContext, useMemo } from "react";
import channelWindows from "@/i18n/locales/en/channel-windows";
import { interpolateTranslation, type TranslationValues } from "@/i18n/types";
import { useAppearance } from "@/providers/appearance-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";

export const LocalizedWindowText = createContext(false);

export type WindowTextKey = keyof typeof channelWindows;

const english = (key: WindowTextKey, values?: TranslationValues) => interpolateTranslation(channelWindows[key], values);

/**
 * Texts of the channel windows (statistics, traffic sources, settings), which both designs share.
 * The classic design keeps its English texts; the new design speaks the interface language.
 */
export function useWindowText() {
  const v2 = useAppearance().appearance.design === "v2";
  const localizeClassic = useContext(LocalizedWindowText);
  const i18n = useOptionalI18n();
  const t = i18n?.t;
  const interfaceLocale = i18n?.locale;
  return useMemo(() => {
    const translated = (v2 || localizeClassic) && t && interfaceLocale;
    return {
      v2,
      say: translated ? (key: WindowTextKey, values?: TranslationValues) => t(key, values) : english,
      /** For numbers and dates; the classic design leaves them to the browser. */
      locale: translated ? (interfaceLocale === "ru" ? "ru-RU" : "en-US") : undefined,
    };
  }, [v2, localizeClassic, t, interfaceLocale]);
}

export type WindowText = ReturnType<typeof useWindowText>;
