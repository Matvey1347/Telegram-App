/** The two interface designs and their themes (docs/design-system/nexeloq-v2/SPEC.md). */
export const APP_DESIGNS = ["classic", "v2"] as const;
export const APP_THEMES = ["light", "dark", "system"] as const;
export type AppDesign = (typeof APP_DESIGNS)[number];
export type AppTheme = (typeof APP_THEMES)[number];

/** Stored form of the choice, in the account and in the browser cookie. */
export type AppAppearanceKey = `${AppDesign}.${AppTheme}`;
export const APP_APPEARANCE_KEYS: readonly AppAppearanceKey[] = APP_DESIGNS.flatMap(
  (design) => APP_THEMES.map((theme) => `${design}.${theme}` as const),
);

export function isAppAppearanceKey(value: unknown): value is AppAppearanceKey {
  return APP_APPEARANCE_KEYS.includes(value as AppAppearanceKey);
}
