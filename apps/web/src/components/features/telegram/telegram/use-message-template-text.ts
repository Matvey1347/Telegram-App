"use client";

import { useMemo } from "react";
import messageTemplates from "@/i18n/locales/en/message-templates";
import { interpolateTranslation, type TranslationValues } from "@/i18n/types";
import { useAppearance } from "@/providers/appearance-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";

export type MessageTemplateTextKey = keyof typeof messageTemplates;

/**
 * Texts of the saved-message windows, which both designs share. The classic
 * design keeps its English texts; the new design speaks the interface language.
 */
export function useMessageTemplateText() {
  const v2 = useAppearance().appearance.design === "v2";
  const i18n = useOptionalI18n();
  const t = v2 ? i18n?.t : undefined;
  const locale = v2 && i18n?.locale === "ru" ? "ru-RU" : "en-US";
  return useMemo(() => {
    const say = (key: MessageTemplateTextKey, values?: TranslationValues) =>
      t ? t(key, values) : interpolateTranslation(messageTemplates[key], values);
    /** "3 канала", "5 каналов": the form follows the number. */
    const channelCount = (count: number) => {
      const rule = new Intl.PluralRules(locale).select(count);
      const form = rule === "one" ? "one" : rule === "few" ? "few" : "many";
      return say(`messageTemplates.scope.channels.${form}`, { count });
    };
    return { v2, say, channelCount };
  }, [v2, t, locale]);
}

export type MessageTemplateText = ReturnType<typeof useMessageTemplateText>;
