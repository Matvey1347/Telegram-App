"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { AccountShell, AppAppearanceKey } from "@telegram-system/shared";
import { useEffect, useRef } from "react";
import { accountApi } from "@/lib/api";
import { type Appearance, parseAppearance, serializeAppearance } from "@/lib/appearance";
import { accountKeys } from "@/lib/query-keys";
import { useAppearance } from "@/providers/appearance-provider";

/** The account is the source of truth; the cookie only paints the first frame. */
export function useAccountAppearanceSync(account: AccountShell | undefined) {
  const { setAppearance } = useAppearance();
  const queryClient = useQueryClient();
  const saved = account?.appearance;
  const loaded = Boolean(account);
  const apply = useRef(setAppearance);
  useEffect(() => {
    apply.current = setAppearance;
  });
  // Runs only when the account value changes, so it never fights a choice being made.
  useEffect(() => {
    if (saved) apply.current(parseAppearance(saved));
  }, [saved]);
  // The shell is persisted and trusted for a day: a copy from an earlier page load
  // may miss a choice made on another device, so it is read once more.
  useEffect(() => {
    const queryKey = accountKeys.shell();
    const updatedAt = queryClient.getQueryState(queryKey)?.dataUpdatedAt;
    if (loaded && updatedAt !== undefined && updatedAt < performance.timeOrigin) {
      void queryClient.invalidateQueries({ queryKey }, { cancelRefetch: false });
    }
  }, [loaded, queryClient]);
}

/** Applies a design choice at once, saves it to the account and rolls back if saving fails. */
export function useAppearancePreference() {
  const { appearance, setAppearance } = useAppearance();
  const queryClient = useQueryClient();
  const queryKey = accountKeys.shell();
  const readSaved = () => queryClient.getQueryData<AccountShell>(queryKey)?.appearance;
  const writeSaved = (value: AppAppearanceKey | null) =>
    queryClient.setQueryData<AccountShell>(queryKey, (account) =>
      account ? { ...account, appearance: value } : account,
    );

  const update = useMutation({
    // One scope keeps quick clicks arriving at the server in the order they were made.
    scope: { id: "account-appearance" },
    mutationFn: ({ next }: { next: Appearance; previous: Appearance }) =>
      accountApi.updateAppearance(serializeAppearance(next)),
    onMutate: async ({ next }) => {
      await queryClient.cancelQueries({ queryKey });
      const saved = readSaved();
      // The cache first: switching design remounts the shell, which reads it.
      writeSaved(serializeAppearance(next));
      setAppearance(next);
      return { saved };
    },
    onError: (_error, { next, previous }, context) => {
      const current = readSaved();
      // A later choice wins over the rollback of an earlier one.
      if (current && current !== serializeAppearance(next)) return;
      writeSaved(context?.saved ?? null);
      setAppearance(previous);
      void queryClient.invalidateQueries({ queryKey });
    },
  });

  return { choose: (next: Appearance) => update.mutate({ next, previous: appearance }) };
}
