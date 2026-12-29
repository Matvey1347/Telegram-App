import { cookies, headers } from "next/headers";
import { type Appearance, appearanceFromCookies } from "./appearance";
import { NEW_DESIGN_HEADER } from "./new-design-url";

/** What this request shows: the saved choice, and the new design on every `/new` address. */
export async function serverAppearance(): Promise<{ saved: Appearance; shown: Appearance; newDesign: boolean }> {
  const [cookieStore, headerStore] = await Promise.all([cookies(), headers()]);
  const saved = appearanceFromCookies((name) => cookieStore.get(name)?.value);
  const newDesign = headerStore.has(NEW_DESIGN_HEADER);
  return { saved, newDesign, shown: newDesign ? { ...saved, design: "v2" } : saved };
}
