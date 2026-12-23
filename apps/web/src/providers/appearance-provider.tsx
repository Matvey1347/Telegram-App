"use client";

import { createContext, type PropsWithChildren, useContext, useLayoutEffect, useMemo, useState } from "react";
import {
  type Appearance,
  applyAppearance,
  DEFAULT_APPEARANCE,
  writeAppearanceCookie,
} from "@/lib/appearance";
import { applyChromeColor } from "@/lib/appearance-chrome";
import { TELEGRAM_WEB_APP_SDK_READY_EVENT } from "@/components/telegram/telegram-web-app-sdk";

type AppearanceContextValue = {
  appearance: Appearance;
  setAppearance: (next: Appearance) => void;
};

const AppearanceContext = createContext<AppearanceContextValue>({
  appearance: DEFAULT_APPEARANCE,
  setAppearance: () => undefined,
});

/** Owns the design switch for internal Nexeloq routes only; Groshly never mounts it. */
export function AppearanceProvider({
  initialAppearance = DEFAULT_APPEARANCE,
  children,
}: PropsWithChildren<{ initialAppearance?: Appearance }>) {
  const [appearance, setState] = useState(initialAppearance);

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
    applyAppearance(DEFAULT_APPEARANCE);
    applyChromeColor();
  }, []);

  const value = useMemo<AppearanceContextValue>(
    () => ({
      appearance,
      setAppearance: (next) => {
        writeAppearanceCookie(next);
        setState(next);
      },
    }),
    [appearance],
  );
  return <AppearanceContext.Provider value={value}>{children}</AppearanceContext.Provider>;
}

export function useAppearance() {
  return useContext(AppearanceContext);
}
