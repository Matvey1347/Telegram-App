"use client";

import { useCallback } from "react";
import { interpolateTranslation } from "@/i18n/types";
import { useOptionalI18n } from "@/providers/i18n-provider";
import ru from "@/i18n/ui-text/ru";

export type UiText = (source: string, values?: Record<string, string | number>) => string;

/**
 * CRM and chat texts, keyed by the English sentence itself: English needs no
 * dictionary, Russian lives in `ui-text/ru*`. `ui-text.guard.test.ts` fails on
 * a bare English string in these folders and on a missing Russian entry.
 */
export function useUiText(): UiText {
  const russian = useOptionalI18n()?.locale === "ru";
  return useCallback(
    (source, values) => interpolateTranslation((russian ? ru[source] : undefined) ?? source, values),
    [russian],
  );
}

/** Locale for dates, times and numbers: Russian is 24-hour, English keeps the browser's own. */
export function useUiLocale(): string | undefined {
  return useOptionalI18n()?.locale === "ru" ? "ru-RU" : undefined;
}
