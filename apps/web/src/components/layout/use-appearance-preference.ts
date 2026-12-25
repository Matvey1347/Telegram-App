"use client";

import { type QueryClient, useMutation, useQueryClient } from "@tanstack/react-query";
import type { AccountShell, AppAppearanceKey } from "@telegram-system/shared";
import { useEffect, useRef } from "react";
import { useNewDesignUrl } from "@/components/navigation/new-design-context";
import { accountApi } from "@/lib/api";
import { type Appearance, parseAppearance, serializeAppearance } from "@/lib/appearance";
import { accountKeys } from "@/lib/query-keys";
import { useAppearance } from "@/providers/appearance-provider";

/** The account is the source of truth; the cookie only paints the first frame. */
export function useAccountAppearanceSync(account: AccountShell | undefined) {
  const { syncAppearance } = useAppearance();
  const queryClient = useQueryClient();
  const saved = account?.appearance;
  const loaded = Boolean(account);
  const apply = useRef(syncAppearance);
  useEffect(() => {
    apply.current = syncAppearance;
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

type SaveHistory = {
  latest: number;
  pending: number;
  /** What the server is known to hold, and what the page showed for it. */
  confirmed?: { saved: AppAppearanceKey | null | undefined; shown: Appearance };
};
// Per query client, not per component: switching design remounts the settings.
const histories = new WeakMap<QueryClient, SaveHistory>();

/** Applies a design choice at once, saves it to the account and rolls back if saving fails. */
export function useAppearancePreference() {
  const { saved, setAppearance } = useAppearance();
  const newDesign = useNewDesignUrl();
  const queryClient = useQueryClient();
  const queryKey = accountKeys.shell();
  const history = () => {
    const known = histories.get(queryClient) ?? { latest: 0, pending: 0 };
    histories.set(queryClient, known);
    return known;
  };
  const writeSaved = (value: AppAppearanceKey | null) =>
    queryClient.setQueryData<AccountShell>(queryKey, (account) =>
      account ? { ...account, appearance: value } : account,
    );

  const update = useMutation({
    // One scope keeps quick clicks arriving at the server in the order they were made.
    scope: { id: "account-appearance" },
    mutationFn: ({ next }: { next: Appearance; previous: Appearance }) =>
      accountApi.updateAppearance(serializeAppearance(next)),
    onMutate: async ({ next, previous }) => {
      const log = history();
      if (log.pending === 0) {
        log.confirmed = { saved: queryClient.getQueryData<AccountShell>(queryKey)?.appearance, shown: previous };
      }
      log.pending += 1;
      const turn = (log.latest += 1);
      await queryClient.cancelQueries({ queryKey });
      // The cache first: switching design remounts the shell, which reads it.
      writeSaved(serializeAppearance(next));
      setAppearance(next);
      return { turn };
    },
    onSuccess: async (_saved, { next }, context) => {
      history().confirmed = { saved: serializeAppearance(next), shown: next };
      if (context.turn !== history().latest) return;
      // A re-read during the save may have brought the previous choice back.
      await queryClient.cancelQueries({ queryKey });
      if (context.turn !== history().latest) return;
      writeSaved(serializeAppearance(next));
      setAppearance(next);
    },
    onError: (_error, _variables, context) => {
      const { latest, confirmed } = history();
      // A later choice wins over the rollback of an earlier one.
      if (context?.turn !== latest || !confirmed) return;
      writeSaved(confirmed.saved ?? null);
      setAppearance(confirmed.shown);
      void queryClient.invalidateQueries({ queryKey });
    },
    onSettled: () => {
      history().pending -= 1;
    },
  });

  return {
    // On `/new/...` the address holds the design: only the theme is a choice, plain addresses keep theirs.
    choose: (next: Appearance) => update.mutate({ next: newDesign ? { ...next, design: saved.design } : next, previous: saved }),
  };
}
