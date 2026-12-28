import type { Metadata } from "next";
import { cookies } from "next/headers";
import { AppProvider } from "@/providers/app-provider";
import { APP_LOCALE_COOKIE, normalizeAppLocale } from "@/i18n/types";
import { appearanceScript } from "@/lib/appearance";
import { serverAppearance } from "@/lib/server-appearance";
import "./nexeloq-v2.css";
import "./nexeloq-v2/charts.css";
import "./nexeloq-v2/components.css";
import "./nexeloq-v2/crm.css";

const GREEN_ICONS: Metadata["icons"] = {
  icon: [{ url: "/brand/v2/app-icon-192.png", sizes: "192x192", type: "image/png" }],
  shortcut: "/brand/v2/app-icon-192.png",
  apple: [{ url: "/brand/v2/app-icon-180.png", sizes: "180x180", type: "image/png" }],
};

/** The new design has the green icon, classic the blue one. An app installed from the new design starts in it. */
export async function generateMetadata(): Promise<Metadata> {
  const { shown } = await serverAppearance();
  return shown.design === "v2" ? { manifest: "/new.webmanifest", icons: GREEN_ICONS } : {};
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
