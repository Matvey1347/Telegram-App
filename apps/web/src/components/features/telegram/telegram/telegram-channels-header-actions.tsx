"use client";

import { Download, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/primitives";
import type { TelegramChannelsTab } from "./telegram-channels-route-state";
import { useUiText } from "@/i18n/ui-text";

export function TelegramChannelsHeaderActions({
  tab,
  hasChannels,
  canConnectAccount,
  canCreateChannels,
  onCreateNetwork,
  onConnectAccount,
  onSyncAll,
  onExport,
  onImport,
}: {
  tab: TelegramChannelsTab;
  hasChannels: boolean;
  canConnectAccount: boolean;
  /** `channels.create`: import a channel or create a network. */
  canCreateChannels: boolean;
  onCreateNetwork: () => void;
  onConnectAccount: () => void;
  /** Left out without `channels.editAny`. */
  onSyncAll?: () => void;
  onExport: () => void;
  onImport: () => void;
}) {
  const tx = useUiText();
  if (tab === "networks") {
    return canCreateChannels ? <Button onClick={onCreateNetwork}>{tx("Create network")}</Button> : null;
  }
  if (tab === "accounts") {
    return (
      <Button disabled={!canConnectAccount} onClick={onConnectAccount}>
        {tx("Connect account")}
      </Button>
    );
  }
  return (
    <div className="flex flex-wrap justify-end gap-2">
      {onSyncAll ? (
        <Button
          type="button"
          onClick={onSyncAll}
          className="inline-flex items-center gap-2"
        >
          <RefreshCw size={16} />
          {tx("Sync all channels")}
        </Button>
      ) : null}
      <Button
        type="button"
        onClick={onExport}
        disabled={!hasChannels}
        className="inline-flex items-center gap-2"
      >
        <Download size={16} />
        {tx("Export")}
      </Button>
      {canCreateChannels ? <Button onClick={onImport}>{tx("Import")}</Button> : null}
    </div>
  );
}
