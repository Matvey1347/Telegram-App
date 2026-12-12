"use client";

import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { useI18n } from "@/providers/i18n-provider";
import { usePullToRefresh } from "@/components/layout/use-pull-to-refresh";

/**
 * Owns the pull gesture so its per-touchmove state re-renders only this
 * indicator, never the app shell. Shows a spinner only for pull-triggered
 * refreshes; the header refresh button keeps its own spinner.
 */
export function PullToRefresh({
  onRefresh,
  refreshing,
}: {
  onRefresh: () => void;
  refreshing: boolean;
}) {
  const { t } = useI18n();
  const [pullTriggered, setPullTriggered] = useState(false);
  const [wasRefreshing, setWasRefreshing] = useState(refreshing);
  if (wasRefreshing !== refreshing) {
    setWasRefreshing(refreshing);
    if (!refreshing) setPullTriggered(false);
  }
  const { distance, ready } = usePullToRefresh({
    refreshing,
    onRefresh: () => {
      setPullTriggered(true);
      onRefresh();
    },
  });
  const spinning = refreshing && pullTriggered;
  const offset = spinning ? 40 : distance;
  const visible = spinning || distance > 0;
  return (
    <div
      data-pull-refresh-indicator={visible || undefined}
      role="status"
      aria-live="polite"
      aria-label={visible ? t("navigation.refreshData") : undefined}
      className="pointer-events-none fixed inset-x-0 z-20 flex justify-center lg:hidden"
      style={{
        top: "calc(3.5rem + env(safe-area-inset-top))",
        transform: `translateY(${offset - 32}px)`,
        opacity: visible ? 1 : 0,
      }}
    >
      {visible && (
        <span className="flex size-9 items-center justify-center rounded-full border border-neutral-700 bg-neutral-900 text-neutral-200 shadow-lg">
          <RefreshCw
            size={18}
            className={spinning ? "animate-spin" : ready ? "text-sky-300" : ""}
            style={spinning ? undefined : { transform: `rotate(${distance * 6}deg)` }}
          />
        </span>
      )}
    </div>
  );
}
