"use client";

import { useEffect, useRef, useState } from "react";
import { ErrorState } from "@/components/ui/feedback-states";
import { APPEARANCE_COOKIE, DESIGN_OVERRIDE_COOKIE, resolveAppearance } from "@/lib/appearance";
import { claimChunkReload } from "@/lib/chunk-load-error";
import { reloadPage, reportBoundaryError } from "@/lib/error-recovery";
import { isNewDesignPath } from "@/lib/new-design-url";
import styles from "./error.module.css";

export default function AppError({ error, reset }: { error?: Error; reset: () => void }) {
  const [theme, setTheme] = useState<"light" | "dark" | null>(null);
  const reported = useRef<Error | undefined>(undefined);
  useEffect(() => {
    if (!error || reported.current === error) return;
    reported.current = error;
    const reporting = reportBoundaryError(error);
    let reload = false;
    try { reload = claimChunkReload(error, window.sessionStorage); } catch { /* Storage may be disabled. */ }
    if (reload) {
      // Give the existing log endpoint a short chance to receive the error before leaving the page.
      void Promise.race([reporting, new Promise((resolve) => setTimeout(resolve, 500))]).then(reloadPage);
    }
  }, [error]);
  useEffect(() => {
    const cookies = new Map(document.cookie.split("; ").map((part) => {
      const index = part.indexOf("=");
      return [part.slice(0, index), part.slice(index + 1)];
    }));
    const appearance = resolveAppearance(cookies.get(APPEARANCE_COOKIE), cookies.get(DESIGN_OVERRIDE_COOKIE));
    if (!isNewDesignPath(window.location.pathname) && appearance.design !== "v2") return;
    const media = window.matchMedia?.("(prefers-color-scheme: dark)");
    const update = () => setTheme(appearance.theme === "dark" || appearance.theme === "system" && media?.matches ? "dark" : "light");
    update();
    media?.addEventListener?.("change", update);
    return () => media?.removeEventListener?.("change", update);
  }, []);
  if (!theme) return <div className="grid min-h-[50dvh] place-items-center"><ErrorState onRetry={reset} /></div>;
  return <main className={styles.page} data-error-theme={theme}>
    <div className={styles.card} role="alert">
      <div className={styles.icon} aria-hidden>!</div>
      <h1>Что-то пошло не так</h1>
      <p>Попробуйте ещё раз или вернитесь назад.</p>
      <div className={styles.actions}>
        <button type="button" onClick={reloadPage}>Повторить</button>
        <button type="button" onClick={() => window.history.length > 1 ? window.history.back() : window.location.assign("/new")}>Назад</button>
      </div>
    </div>
  </main>;
}
