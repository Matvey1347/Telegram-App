import { cookies, headers } from "next/headers";
import { type Appearance, APPEARANCE_COOKIE, DESIGN_OVERRIDE_COOKIE, resolveAppearance } from "./appearance";
import { NEW_DESIGN_HEADER } from "./new-design-url";

/** What this request shows: the saved choice, and the new design on every `/new` address. */
export async function serverAppearance(): Promise<{ saved: Appearance; shown: Appearance; newDesign: boolean }> {
  const [cookieStore, headerStore] = await Promise.all([cookies(), headers()]);
  const saved = resolveAppearance(cookieStore.get(APPEARANCE_COOKIE)?.value, cookieStore.get(DESIGN_OVERRIDE_COOKIE)?.value);
  const newDesign = headerStore.has(NEW_DESIGN_HEADER);
  return { saved, newDesign, shown: newDesign ? { ...saved, design: "v2" } : saved };
}
