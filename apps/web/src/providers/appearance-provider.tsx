"use client";

import { createContext, type PropsWithChildren, useContext, useLayoutEffect, useMemo, useState } from "react";
import {
  type Appearance,
  applyAppearance,
  DEFAULT_APPEARANCE,
  writeAppearanceCookie,
} from "@/lib/appearance";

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
    applyAppearance(appearance);
    if (appearance.design !== "v2" || appearance.theme !== "system") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = () => applyAppearance(appearance);
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, [appearance]);
  // Leaving the internal app (e.g. to the consumer Finance routes) removes the scope.
  useLayoutEffect(() => () => applyAppearance(DEFAULT_APPEARANCE), []);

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
