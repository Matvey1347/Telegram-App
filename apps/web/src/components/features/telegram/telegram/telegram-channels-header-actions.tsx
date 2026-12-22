"use client";

import { Download, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/primitives";
import type { TelegramChannelsTab } from "./telegram-channels-route-state";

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
  onSyncAll: () => void;
  onExport: () => void;
  onImport: () => void;
}) {
  if (tab === "networks") {
    return canCreateChannels ? <Button onClick={onCreateNetwork}>Create network</Button> : null;
  }
  if (tab === "accounts") {
    return (
      <Button disabled={!canConnectAccount} onClick={onConnectAccount}>
        Connect account
      </Button>
    );
  }
  return (
    <div className="flex flex-wrap justify-end gap-2">
      <Button
        type="button"
        onClick={onSyncAll}
        className="inline-flex items-center gap-2"
      >
        <RefreshCw size={16} />
        Sync all channels
      </Button>
      <Button
        type="button"
        onClick={onExport}
        disabled={!hasChannels}
        className="inline-flex items-center gap-2"
      >
        <Download size={16} />
        Export
      </Button>
      {canCreateChannels ? <Button onClick={onImport}>Import</Button> : null}
    </div>
  );
}
