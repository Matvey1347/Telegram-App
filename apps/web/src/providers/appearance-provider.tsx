"use client";

import { createContext, type PropsWithChildren, useContext, useLayoutEffect, useMemo, useState } from "react";
// eslint-disable-next-line no-restricted-imports -- the prefix itself decides the design
import { usePathname } from "next/navigation";
import { NewDesignNavigation } from "@/components/navigation/new-design-context";
import { isNewDesignPath } from "@/lib/new-design-url";
import {
  type Appearance,
  applyAppearance,
  clearDesignOverride,
  DEFAULT_APPEARANCE,
  OUTSIDE_APPEARANCE,
  readDesignOverride,
  resolveAppearance,
  serializeAppearance,
  writeAppearanceCookie,
} from "@/lib/appearance";
import { applyChromeColor } from "@/lib/appearance-chrome";
import { TELEGRAM_WEB_APP_SDK_READY_EVENT } from "@/components/telegram/telegram-web-app-sdk";

type AppearanceContextValue = {
  /** What the page shows: on `/new/...` always the new design. */
  appearance: Appearance;
  /** The member's own choice, which plain addresses follow. */
  saved: Appearance;
  /** A choice made here: it ends what `/old` opened. */
  setAppearance: (next: Appearance) => void;
  /** The choice saved in the account: `/old` and `/new/...` still win over it. */
  syncAppearance: (saved: Appearance) => void;
};

const AppearanceContext = createContext<AppearanceContextValue>({
  // Groshly uses shared controls without this provider and has no v2 styles.
  appearance: OUTSIDE_APPEARANCE,
  saved: OUTSIDE_APPEARANCE,
  setAppearance: () => undefined,
  syncAppearance: () => undefined,
});

/** Owns the design switch for internal Nexeloq routes only; Groshly never mounts it. */
export function AppearanceProvider({
  initialAppearance = DEFAULT_APPEARANCE,
  initialNewDesign = false,
  children,
}: PropsWithChildren<{ initialAppearance?: Appearance; initialNewDesign?: boolean }>) {
  const [saved, setState] = useState(initialAppearance);
  // The server renders `/new/finance` as `/finance`, so there the layout tells which one it is.
  const pathname = usePathname();
  const newDesign = typeof window === "undefined" ? initialNewDesign : isNewDesignPath(pathname);
  const appearance = useMemo<Appearance>(() => (newDesign ? { ...saved, design: "v2" } : saved), [newDesign, saved]);

  useLayoutEffect(() => {
    const sync = () => {
      applyAppearance(appearance);
      applyChromeColor(appearance.design);
    };
    sync();
    if (appearance.design !== "v2") return;
    window.addEventListener(TELEGRAM_WEB_APP_SDK_READY_EVENT, sync);
    const media = appearance.theme === "system" ? window.matchMedia("(prefers-color-scheme: dark)") : null;
    media?.addEventListener("change", sync);
    return () => {
      window.removeEventListener(TELEGRAM_WEB_APP_SDK_READY_EVENT, sync);
      media?.removeEventListener("change", sync);
    };
  }, [appearance]);
  // Leaving the internal app (e.g. to the consumer Finance routes) removes the scope.
  useLayoutEffect(() => () => {
    applyAppearance(OUTSIDE_APPEARANCE);
    applyChromeColor(OUTSIDE_APPEARANCE.design);
  }, []);

  const value = useMemo<AppearanceContextValue>(
    () => ({
      appearance,
      saved,
      setAppearance: (next) => {
        clearDesignOverride();
        writeAppearanceCookie(next);
        setState(next);
      },
      syncAppearance: (account) => {
        writeAppearanceCookie(account);
        setState(resolveAppearance(serializeAppearance(account), readDesignOverride()));
      },
    }),
    [appearance, saved],
  );
  return (
    <AppearanceContext.Provider value={value}>
      <NewDesignNavigation active={newDesign}>{children}</NewDesignNavigation>
    </AppearanceContext.Provider>
  );
}

export function useAppearance() {
  return useContext(AppearanceContext);
}
