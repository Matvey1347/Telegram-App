import { cookies } from "next/headers";
import { AppProvider } from "@/providers/app-provider";
import { APP_LOCALE_COOKIE, normalizeAppLocale } from "@/i18n/types";
import { APPEARANCE_COOKIE, appearanceScript, DESIGN_OVERRIDE_COOKIE, resolveAppearance } from "@/lib/appearance";
import "./nexeloq-v2.css";
import "./nexeloq-v2/charts.css";
import "./nexeloq-v2/components.css";
import "./nexeloq-v2/crm.css";

export default async function InternalLayout({ children }: { children: React.ReactNode }) {
  const cookieStore = await cookies();
  const locale = normalizeAppLocale(cookieStore.get(APP_LOCALE_COOKIE)?.value);
  const appearance = resolveAppearance(cookieStore.get(APPEARANCE_COOKIE)?.value, cookieStore.get(DESIGN_OVERRIDE_COOKIE)?.value);
  const script = appearanceScript(appearance);
  return (
    <>
      {/* Set the chosen design before the first paint; classic renders nothing extra. */}
      {script && <script dangerouslySetInnerHTML={{ __html: script }} />}
      <AppProvider initialLocale={locale} initialAppearance={appearance}>{children}</AppProvider>
    </>
  );
}
