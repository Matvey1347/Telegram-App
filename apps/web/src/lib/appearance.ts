/**
 * Two interface designs live side by side (docs/design-system/nexeloq-v2/SPEC.md):
 * "v2" is the default with its own theme, "classic" is kept as a spare to look things up.
 * Everything v2 is scoped to `html[data-design="v2"]`; classic sets no attribute.
 */
import { APP_DESIGNS, APP_THEMES, type AppAppearanceKey, type AppDesign, type AppTheme } from "@telegram-system/shared";

export const APPEARANCE_COOKIE = "nexeloq-design-choice";
/** Written before v2 became the default: only its theme still counts. */
export const LEGACY_APPEARANCE_COOKIE = "nexeloq-appearance";
/** Session cookie set by `/old`: wins over the saved design, not over the theme. `/new/...` needs none, see `new-design-url.ts`. */
export const DESIGN_OVERRIDE_COOKIE = "nexeloq-design-view";
const ONE_YEAR_SECONDS = 31_536_000;

export const DESIGNS = APP_DESIGNS;
export const THEMES = APP_THEMES;
export type { AppDesign, AppTheme };
export type Appearance = { design: AppDesign; theme: AppTheme };

export const DEFAULT_APPEARANCE: Appearance = { design: "v2", theme: "light" };
/** Groshly and other pages outside the internal app: no design attributes, whatever the member chose. */
export const OUTSIDE_APPEARANCE: Appearance = { design: "classic", theme: "light" };

/** Cookie format `<design>.<theme>`; anything unknown falls back to the default design. */
export function parseAppearance(value: string | null | undefined): Appearance {
  const [design, theme] = (value ?? "").split(".");
  return {
    design: DESIGNS.find((item) => item === design) ?? DEFAULT_APPEARANCE.design,
    theme: THEMES.find((item) => item === theme) ?? DEFAULT_APPEARANCE.theme,
  };
}

/** What to show now: the saved choice, unless `/old` opened this session. */
export function resolveAppearance(saved: string | null | undefined, override: string | null | undefined): Appearance {
  const appearance = parseAppearance(saved);
  return { ...appearance, design: DESIGNS.find((item) => item === override) ?? appearance.design };
}

/** The choice this browser remembers, without the `/old` visit. */
export function savedAppearance(cookie: (name: string) => string | undefined): Appearance {
  const saved = cookie(APPEARANCE_COOKIE);
  if (saved) return parseAppearance(saved);
  return { ...DEFAULT_APPEARANCE, theme: parseAppearance(cookie(LEGACY_APPEARANCE_COOKIE)).theme };
}

/** What a page opened with these cookies shows. */
export function appearanceFromCookies(cookie: (name: string) => string | undefined): Appearance {
  return resolveAppearance(serializeAppearance(savedAppearance(cookie)), cookie(DESIGN_OVERRIDE_COOKIE));
}

export function serializeAppearance({ design, theme }: Appearance): AppAppearanceKey {
  return `${design}.${theme}`;
}

export function writeAppearanceCookie(appearance: Appearance) {
  document.cookie = `${APPEARANCE_COOKIE}=${serializeAppearance(appearance)}; Path=/; Max-Age=${ONE_YEAR_SECONDS}; SameSite=Lax`;
}

export function readDesignOverride() {
  return document.cookie.split("; ").find((item) => item.startsWith(`${DESIGN_OVERRIDE_COOKIE}=`))?.split("=")[1];
}

/** A choice made by the member ends what `/old` opened. */
export function clearDesignOverride() {
  document.cookie = `${DESIGN_OVERRIDE_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
}

/** Self-contained: it is also serialized into the pre-paint script below. */
export function applyAppearance({ design, theme }: Appearance) {
  const root = document.documentElement;
  if (design !== "v2") {
    root.removeAttribute("data-design");
    root.removeAttribute("data-theme");
    root.removeAttribute("data-legacy-ios-status-bar");
    return;
  }
  // iOS 26+ freezes the OS version in its UA. Home-screen apps can omit the
  // Safari version too, so use anchor positioning (added in Safari 26) there.
  const ios = /iPhone OS|iPad/.test(navigator.userAgent);
  const safariVersion = navigator.userAgent.match(/Version\/(\d+)/);
  const modernIos = Number(safariVersion?.[1] ?? 0) >= 26 || !!window.CSS?.supports?.("position-area", "top");
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone;
  if (standalone && ios && !modernIos) root.setAttribute("data-legacy-ios-status-bar", "true");
  else root.removeAttribute("data-legacy-ios-status-bar");
  const dark = theme === "dark" || (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  root.setAttribute("data-design", "v2");
  root.setAttribute("data-theme", dark ? "dark" : "light");
}

/** Inline script that sets the attributes before first paint; empty for classic. */
export function appearanceScript(appearance: Appearance) {
  return appearance.design === "v2" ? `(${applyAppearance.toString()})(${JSON.stringify(appearance)})` : "";
}
