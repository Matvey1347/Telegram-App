"use client";

import { Download, Link2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/primitives";
import type {
  TelegramChannelsTab,
} from "./telegram-channels-route-state";

export function TelegramChannelsHeaderActions({
  tab,
  hasChannels,
  onCreateNetwork,
  onConnectAccount,
  onSyncAll,
  onExport,
  onImport,
  onCreateInviteLinks,
}: {
  tab: TelegramChannelsTab;
  hasChannels: boolean;
  onCreateNetwork: () => void;
  onConnectAccount: () => void;
  onSyncAll: () => void;
  onExport: () => void;
  onImport: () => void;
  onCreateInviteLinks: () => void;
}) {
  if (tab === "networks") {
    return <Button onClick={onCreateNetwork}>Create network</Button>;
  }
  if (tab === "accounts") {
    return <Button onClick={onConnectAccount}>Connect account</Button>;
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
      <Button type="button" variant="secondary" onClick={onCreateInviteLinks}>
        <Link2 size={16} aria-hidden /> Invite links
      </Button>
      <Button onClick={onImport}>Import</Button>
    </div>
  );
}
