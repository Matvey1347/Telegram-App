"use client";

import { CircleHelp, RefreshCw, Settings } from "lucide-react";
import { Button } from "@/components/ui/primitives";
import { useUiText } from "@/i18n/ui-text";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { InfoTooltip } from "./channel-analytics-primitives";

const iconClass =
  "flex h-11 w-11 items-center justify-center rounded-lg border border-slate-600/80 bg-slate-900 text-slate-200 transition hover:border-blue-400/70 hover:bg-slate-800 hover:text-white";

/** Header actions of the channel screen. Settings and sync write data, so they need channels.editAny. */
export function ChannelAnalyticsActions({
  canEdit,
  lastSyncTip,
  isSyncing,
  onSettings,
  onSyncStatus,
  onSync,
}: {
  canEdit: boolean;
  lastSyncTip: string;
  isSyncing: boolean;
  onSettings: () => void;
  onSyncStatus: () => void;
  onSync: () => void;
}) {
  const tx = useUiText();
  const i18n = useOptionalI18n();
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {canEdit ? (
        <Button
          type="button"
          variant="secondary"
          onClick={onSettings}
          className="inline-flex h-11 items-center justify-center gap-2"
        >
          <Settings size={16} /> {tx("Settings")}
        </Button>
      ) : null}
      <InfoTooltip tip={lastSyncTip}>
        <button type="button" onClick={onSyncStatus} aria-label={i18n?.t("common.syncStatus") ?? tx("Sync status")} className={iconClass}>
          <RefreshCw size={18} />
        </button>
      </InfoTooltip>
      {canEdit ? (
        <>
          <Button
            variant="primary"
            disabled={isSyncing}
            onClick={onSync}
            className="inline-flex h-11 items-center justify-center gap-2 border border-blue-500/40 bg-blue-600/95 px-5 text-white shadow-[0_10px_24px_rgba(37,99,235,0.18)] transition hover:border-blue-400 hover:bg-blue-500"
          >
            <RefreshCw size={16} className={isSyncing ? "animate-spin" : ""} />
            {isSyncing ? tx("Syncing...") : tx("Sync")}
          </Button>
          <InfoTooltip tip={tx("Sync uses the best connected source available for each data type and records attribution.")}>
            <button type="button" onClick={onSync} aria-label={i18n?.t("common.syncInfo") ?? tx("About sync")} className={iconClass}>
              <CircleHelp size={18} />
            </button>
          </InfoTooltip>
        </>
      ) : null}
    </div>
  );
}
