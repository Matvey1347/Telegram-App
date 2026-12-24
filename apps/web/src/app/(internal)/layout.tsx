import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { AppProvider } from "@/providers/app-provider";
import { APP_LOCALE_COOKIE, normalizeAppLocale } from "@/i18n/types";
import { appearanceScript } from "@/lib/appearance";
import { NEW_DESIGN_HEADER } from "@/lib/new-design-url";
import { serverAppearance } from "@/lib/server-appearance";
import "./nexeloq-v2.css";
import "./nexeloq-v2/charts.css";
import "./nexeloq-v2/components.css";
import "./nexeloq-v2/crm.css";

/** An app installed from `/new` starts in the new design. */
export async function generateMetadata(): Promise<Metadata> {
  return (await headers()).has(NEW_DESIGN_HEADER) ? { manifest: "/new.webmanifest" } : {};
}

export default async function InternalLayout({ children }: { children: React.ReactNode }) {
  const locale = normalizeAppLocale((await cookies()).get(APP_LOCALE_COOKIE)?.value);
  const { saved, shown, newDesign } = await serverAppearance();
  const script = appearanceScript(shown);
  return (
    <>
      {/* Set the chosen design before the first paint; classic renders nothing extra. */}
      {script && <script dangerouslySetInnerHTML={{ __html: script }} />}
      <AppProvider initialLocale={locale} initialAppearance={saved} initialNewDesign={newDesign}>{children}</AppProvider>
    </>
  );
}
