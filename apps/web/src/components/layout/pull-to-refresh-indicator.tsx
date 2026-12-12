"use client";

import { RefreshCw } from "lucide-react";
import { useI18n } from "@/providers/i18n-provider";

/** Mobile-only spinner that follows the pull gesture below the fixed header. */
export function PullToRefreshIndicator({
  distance,
  ready,
  refreshing,
}: {
  distance: number;
  ready: boolean;
  refreshing: boolean;
}) {
  const { t } = useI18n();
  if (!refreshing && distance <= 0) return null;
  const offset = refreshing ? 40 : distance;
  return (
    <div
      data-pull-refresh-indicator
      role="status"
      aria-label={t("navigation.refreshData")}
      className="pointer-events-none fixed inset-x-0 z-20 flex justify-center lg:hidden"
      style={{ top: "calc(3.5rem + env(safe-area-inset-top))", transform: `translateY(${offset - 32}px)` }}
    >
      <span className="flex size-9 items-center justify-center rounded-full border border-neutral-700 bg-neutral-900 text-neutral-200 shadow-lg">
        <RefreshCw
          size={18}
          className={refreshing ? "animate-spin" : ready ? "text-sky-300" : ""}
          style={refreshing ? undefined : { transform: `rotate(${distance * 6}deg)` }}
        />
      </span>
    </div>
  );
}
