"use client";

import { publicWebEnvironment } from "@/config/public-env";
import { useUiText } from "@/i18n/ui-text";

export function DatabaseEnvironmentBadge() {
  const tx = useUiText();
  const environment = publicWebEnvironment.databaseEnvironment;
  if (!publicWebEnvironment.isDevelopment || !["local", "production"].includes(environment ?? "")) return null;
  const live = environment === "production";

  return (
    <div
      className={`pointer-events-none fixed right-3 top-[calc(3.625rem+env(safe-area-inset-top))] z-[100] lg:right-5 lg:top-0 lg:py-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-bold tracking-wide shadow-lg ${live ? "border-red-400 bg-red-950 text-red-100" : "border-amber-500/50 bg-amber-950/95 text-amber-200"}`}
      role="status"
    >
      {live ? tx("PRODUCTION — LIVE ACTIONS") : tx("LOCAL DATABASE")}
    </div>
  );
}
