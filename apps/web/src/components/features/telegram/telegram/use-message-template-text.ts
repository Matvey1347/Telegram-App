"use client";

import { useMemo } from "react";
import messageTemplates from "@/i18n/locales/en/message-templates";
import { interpolateTranslation, type TranslationValues } from "@/i18n/types";
import { useOptionalI18n } from "@/providers/i18n-provider";

export type MessageTemplateTextKey = keyof typeof messageTemplates;

/** Texts of the saved-message windows in the interface language. */
export function useMessageTemplateText() {
  const i18n = useOptionalI18n();
  const t = i18n?.t;
  const locale = i18n?.locale === "ru" ? "ru-RU" : "en-US";
  return useMemo(() => {
    const say = (key: MessageTemplateTextKey, values?: TranslationValues) =>
      t ? t(key, values) : interpolateTranslation(messageTemplates[key], values);
    /** "3 канала", "5 каналов": the form follows the number. */
    const channelCount = (count: number) => {
      const rule = new Intl.PluralRules(locale).select(count);
      const form = rule === "one" ? "one" : rule === "few" ? "few" : "many";
      return say(`messageTemplates.scope.channels.${form}`, { count });
    };
    return { say, channelCount };
  }, [t, locale]);
}

export type MessageTemplateText = ReturnType<typeof useMessageTemplateText>;
