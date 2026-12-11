"use client";
import { financeBrandIcon } from "@finance-web/lib/finance-brand-icon";

import { useEffect, useState } from "react";
import { ConsumerFinanceLanding } from "@consumer-finance/web/components/app/consumer-finance-landing";
import { consumerFinanceAuthApi } from "@consumer-finance/web/lib/api/consumer-finance-auth-api";
import { writeSessionHint } from "@finance-web/lib/session-hint";
import { publicFinanceWebEnvironment } from "@finance-web/config/public-env";
import { applyFinanceDocumentMetadata } from "@consumer-finance/web/components/hooks/use-finance-bot-branding";

type Locale = "uk" | "en";
type Theme = "light" | "dark";

function savePreference(name: string, value: string) {
  window.localStorage.setItem(name, value);
  document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=31536000; SameSite=Lax`;
}

export function FinanceMarketingHome({ initialLocale, initialTheme }: { initialLocale: Locale; initialTheme: Theme }) {
  const [locale, setLocale] = useState(initialLocale);
  const [theme, setTheme] = useState(initialTheme);
  useEffect(() => {
    applyFinanceDocumentMetadata(
      theme,
      locale,
      locale === "en"
        ? "Groshly — Personal Finance"
        : "Groshly — особисті фінанси в Telegram і браузері",
      publicFinanceWebEnvironment.isDevelopment,
    );
  }, [locale, theme]);
  // Fallback for signed-in browsers without a hint cookie (pre-deploy sessions).
  useEffect(() => {
    let active = true;
    async function redirectIfSignedIn() {
      try {
        const response = await fetch("/api/finance/context", { credentials: "include", cache: "no-store" });
        const botId = response.ok ? ((await response.json()) as { financeBotId?: unknown }).financeBotId : null;
        if (typeof botId !== "string" || !botId.trim()) return;
        const session = await consumerFinanceAuthApi.session(botId);
        if (!active || !session.authenticated) return;
        writeSessionHint(true);
        window.location.replace("/app");
      } catch {
        // Session check failed: keep showing the landing.
      }
    }
    void redirectIfSignedIn();
    return () => { active = false; };
  }, []);
  return <ConsumerFinanceLanding
    locale={locale}
    theme={theme}
    iconUrl={financeBrandIcon(theme)}
    onLocaleChange={(next) => {
      const value = next === "en" ? "en" : "uk";
      setLocale(value);
      savePreference("groshly-language", value);
      document.documentElement.lang = value;
    }}
    onThemeChange={() => {
      const value = theme === "dark" ? "light" : "dark";
      setTheme(value);
      savePreference("groshly-theme", value);
      document.querySelector('meta[name="theme-color"]')?.setAttribute("content", value === "dark" ? "#101d17" : "#f7f8f4");
    }}
  />;
}
