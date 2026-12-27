"use client";

import { useMemo } from "react";
import publicationSchedules from "@/i18n/locales/en/publication-schedules";
import { interpolateTranslation, type TranslationValues } from "@/i18n/types";
import { useAppearance } from "@/providers/appearance-provider";
import { useOptionalI18n } from "@/providers/i18n-provider";

/** The schedules window is shared: the classic design keeps its English texts, the new one speaks the interface language. */
export function usePublicationScheduleText() {
  const v2 = useAppearance().appearance.design === "v2";
  const i18n = useOptionalI18n();
  const t = v2 ? i18n?.t : undefined;
  const ru = v2 && i18n?.locale === "ru";
  return useMemo(() => ({
    v2, ru,
    say: (key: keyof typeof publicationSchedules, values?: TranslationValues) =>
      t ? t(key, values) : interpolateTranslation(publicationSchedules[key], values),
  }), [v2, ru, t]);
}
