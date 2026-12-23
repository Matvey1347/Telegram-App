/**
 * Two interface designs live side by side (docs/design-system/nexeloq-v2/SPEC.md):
 * "classic" is the untouched default, "v2" is the green redesign with its own theme.
 * Everything v2 is scoped to `html[data-design="v2"]`; classic sets no attribute.
 */
export const APPEARANCE_COOKIE = "nexeloq-appearance";
/** Session cookie set by `/old` and `/new`: wins over the saved design, not over the theme. */
export const DESIGN_OVERRIDE_COOKIE = "nexeloq-design-override";
const ONE_YEAR_SECONDS = 31_536_000;

export const DESIGNS = ["classic", "v2"] as const;
export const THEMES = ["light", "dark", "system"] as const;
export type AppDesign = (typeof DESIGNS)[number];
export type AppTheme = (typeof THEMES)[number];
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

/** What to show now: the saved choice, unless `/old` or `/new` opened this session. */
export function resolveAppearance(saved: string | null | undefined, override: string | null | undefined): Appearance {
  const appearance = parseAppearance(saved);
  return { ...appearance, design: DESIGNS.find((item) => item === override) ?? appearance.design };
}

export function serializeAppearance({ design, theme }: Appearance) {
  return `${design}.${theme}`;
}

export function writeAppearanceCookie(appearance: Appearance) {
  document.cookie = `${APPEARANCE_COOKIE}=${serializeAppearance(appearance)}; Path=/; Max-Age=${ONE_YEAR_SECONDS}; SameSite=Lax`;
  document.cookie = `${DESIGN_OVERRIDE_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
}

/** Self-contained: it is also serialized into the pre-paint script below. */
export function applyAppearance({ design, theme }: Appearance) {
  const root = document.documentElement;
  if (design !== "v2") {
    root.removeAttribute("data-design");
    root.removeAttribute("data-theme");
    return;
  }
  const dark = theme === "dark" || (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  root.setAttribute("data-design", "v2");
  root.setAttribute("data-theme", dark ? "dark" : "light");
}

/** Inline script that sets the attributes before first paint; empty for classic. */
export function appearanceScript(appearance: Appearance) {
  return appearance.design === "v2" ? `(${applyAppearance.toString()})(${JSON.stringify(appearance)})` : "";
}
