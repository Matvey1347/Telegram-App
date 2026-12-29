import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { AppProvider } from "@/providers/app-provider";
import { APP_LOCALE_COOKIE, normalizeAppLocale } from "@/i18n/types";
import { appearanceScript } from "@/lib/appearance";
import { V2_CHROME } from "@/lib/appearance-chrome";
import { serverAppearance } from "@/lib/server-appearance";
import "./nexeloq-v2.css";
import "./nexeloq-v2/charts.css";
import "./nexeloq-v2/components.css";
import "./nexeloq-v2/crm.css";

const GREEN_ICONS: Metadata["icons"] = {
  icon: [{ url: "/brand/v2/app-icon-192.png", sizes: "192x192", type: "image/png" }],
  shortcut: "/brand/v2/app-icon-192.png",
  apple: [{ url: "/brand/v2/app-icon-white-180.png", sizes: "180x180", type: "image/png" }],
};

/** The new design has the green icon, classic the blue one. An app installed from a `/new` address starts there. */
export async function generateMetadata(): Promise<Metadata> {
  const { shown, newDesign } = await serverAppearance();
  if (shown.design !== "v2") return {};
  return newDesign ? { manifest: "/new.webmanifest", icons: GREEN_ICONS } : { icons: GREEN_ICONS };
}

/** The browser bar of the first frame; `applyChromeColor` follows later theme changes. */
export async function generateViewport(): Promise<Viewport> {
  const { shown } = await serverAppearance();
  if (shown.design !== "v2") return {};
  if (shown.theme !== "system") return { themeColor: V2_CHROME[shown.theme] };
  return { themeColor: (["light", "dark"] as const).map((theme) => ({ media: `(prefers-color-scheme: ${theme})`, color: V2_CHROME[theme] })) };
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
