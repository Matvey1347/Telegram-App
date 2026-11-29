"use client";

import { RefreshCw } from "lucide-react";
import { useI18n } from "@/providers/i18n-provider";

export function GlobalRefreshButton({
  refreshing,
  onRefresh,
  compact = false,
}: {
  refreshing: boolean;
  onRefresh: () => void;
  compact?: boolean;
}) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      onClick={onRefresh}
      disabled={refreshing}
      aria-busy={refreshing}
      className={`flex shrink-0 cursor-pointer disabled:cursor-wait ${compact ? "h-8 w-8" : "h-10 w-10"} items-center justify-center rounded-lg border border-neutral-800 text-neutral-300 transition hover:bg-neutral-900 hover:text-white`}
      aria-label={t("navigation.refreshData")}
      title={t("navigation.refreshData")}
    >
      <RefreshCw
        size={compact ? 16 : 18}
        className={refreshing ? "animate-spin" : ""}
      />
    </button>
  );
}
