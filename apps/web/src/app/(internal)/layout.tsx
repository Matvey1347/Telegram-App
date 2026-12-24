import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { AppProvider } from "@/providers/app-provider";
import { APP_LOCALE_COOKIE, normalizeAppLocale } from "@/i18n/types";
import { APPEARANCE_COOKIE, appearanceScript, DESIGN_OVERRIDE_COOKIE, resolveAppearance } from "@/lib/appearance";
import { NEW_DESIGN_HEADER } from "@/lib/new-design-url";
import "./nexeloq-v2.css";
import "./nexeloq-v2/charts.css";
import "./nexeloq-v2/components.css";
import "./nexeloq-v2/crm.css";

/** An app installed from `/new` starts in the new design. */
export async function generateMetadata(): Promise<Metadata> {
  return (await headers()).has(NEW_DESIGN_HEADER) ? { manifest: "/new.webmanifest" } : {};
}

export default async function InternalLayout({ children }: { children: React.ReactNode }) {
  const cookieStore = await cookies();
  const locale = normalizeAppLocale(cookieStore.get(APP_LOCALE_COOKIE)?.value);
  const appearance = resolveAppearance(cookieStore.get(APPEARANCE_COOKIE)?.value, cookieStore.get(DESIGN_OVERRIDE_COOKIE)?.value);
  const newDesign = (await headers()).has(NEW_DESIGN_HEADER);
  const script = appearanceScript(newDesign ? { ...appearance, design: "v2" } : appearance);
  return (
    <>
      {/* Set the chosen design before the first paint; classic renders nothing extra. */}
      {script && <script dangerouslySetInnerHTML={{ __html: script }} />}
      <AppProvider initialLocale={locale} initialAppearance={appearance} initialNewDesign={newDesign}>{children}</AppProvider>
    </>
  );
}
