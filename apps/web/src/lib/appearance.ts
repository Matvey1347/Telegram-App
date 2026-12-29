/**
 * Two interface designs live side by side (docs/design-system/nexeloq-v2/SPEC.md):
 * "classic" is the untouched default, "v2" is the green redesign with its own theme.
 * Everything v2 is scoped to `html[data-design="v2"]`; classic sets no attribute.
 */
import { APP_DESIGNS, APP_THEMES, type AppAppearanceKey, type AppDesign, type AppTheme } from "@telegram-system/shared";

export const APPEARANCE_COOKIE = "nexeloq-appearance";
/** Session cookie set by `/old`: wins over the saved design, not over the theme. `/new/...` needs none, see `new-design-url.ts`. */
export const DESIGN_OVERRIDE_COOKIE = "nexeloq-design-override";
const ONE_YEAR_SECONDS = 31_536_000;

export const DESIGNS = APP_DESIGNS;
export const THEMES = APP_THEMES;
export type { AppDesign, AppTheme };
export type Appearance = { design: AppDesign; theme: AppTheme };

export const DEFAULT_APPEARANCE: Appearance = { design: "classic", theme: "light" };

/** Cookie format `<design>.<theme>`; anything unknown falls back to the current design. */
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
  // Older installed iPhone apps can use white status icons on a translucent bar.
  // iOS 27 is known to use dark icons on the light header; keep the fallback for older versions.
  const ios = navigator.userAgent.match(/iPhone OS (\d+)[_\d]*/);
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone;
  if (standalone && ios && Number(ios[1]) < 27) root.setAttribute("data-legacy-ios-status-bar", "true");
  else root.removeAttribute("data-legacy-ios-status-bar");
  const dark = theme === "dark" || (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  root.setAttribute("data-design", "v2");
  root.setAttribute("data-theme", dark ? "dark" : "light");
}

/** Inline script that sets the attributes before first paint; empty for classic. */
export function appearanceScript(appearance: Appearance) {
  return appearance.design === "v2" ? `(${applyAppearance.toString()})(${JSON.stringify(appearance)})` : "";
}
