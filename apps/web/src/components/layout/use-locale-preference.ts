"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { accountApi, type AccountMe } from "@/lib/api";
import type { AccountShell } from "@telegram-system/shared";
import { useI18n } from "@/providers/i18n-provider";
import type { TranslationKey } from "@/i18n/catalog";

export const LOCALE_OPTIONS = [
  { locale: "en" as const, flag: "🇬🇧", labelKey: "navigation.english" },
  { locale: "ru" as const, flag: "🇷🇺", labelKey: "navigation.russian" },
] as const satisfies readonly {
  locale: "en" | "ru";
  flag: string;
  labelKey: TranslationKey;
}[];

/** Saves the interface language to the account and rolls the page back if the save fails. */
export function useLocalePreference() {
  const { locale, setLocale } = useI18n();
  const queryClient = useQueryClient();
  const patchCaches = (next: "en" | "ru") => {
    queryClient.setQueryData<AccountMe>(["account-me"], (account) =>
      account ? { ...account, locale: next } : account,
    );
    queryClient.setQueryData<AccountShell>(["account-shell"], (account) =>
      account ? { ...account, locale: next } : account,
    );
    queryClient.setQueryData(["auth", "me"], (current: unknown) => {
      if (!current || typeof current !== "object") return current;
      const value = current as { user?: Record<string, unknown> };
      return { ...value, user: value.user ? { ...value.user, locale: next } : value.user };
    });
  };
  const update = useMutation({
    mutationFn: async ({ next }: { next: "en" | "ru"; previous: "en" | "ru" }) => {
      await setLocale(next);
      return accountApi.updateLocale(next);
    },
    onMutate: ({ next }) => patchCaches(next),
    onSuccess: ({ locale: savedLocale }) => patchCaches(savedLocale),
    onError: async (_error, { previous }) => {
      patchCaches(previous);
      await setLocale(previous);
    },
  });
  return { locale, update };
}
