"use client";

import { ArrowUpRight, RefreshCw, Send } from "lucide-react";
import type { CurrencySettings, TelegramChannel } from "@/lib/api";
import { buildTelegramPostsUrl } from "@/lib/features/telegram/telegram-posts-url";
import {
  ChannelActionsMenu,
  ChannelMenuAction,
  ChannelMenuLink,
} from "./channel-card-actions";
import { useUiText } from "@/i18n/ui-text";

/** The card menu (with the settings button) shared by the classic and v2 channel cards. */
export function ChannelCatalogMenu({
  channel,
  currencySettings,
  onRestore,
  onArchive,
  onDelete,
  onSync,
  onRefreshPublicData,
}: {
  channel: TelegramChannel;
  currencySettings?: CurrencySettings | null;
  onRestore?: (channelId: string) => void;
  onArchive?: (channelId: string) => void;
  onDelete?: (channel: TelegramChannel) => void;
  /** Omitted without channels.editAny: hides sync and channel settings. */
  onSync?: (channel: TelegramChannel) => void;
  onRefreshPublicData?: (username: string) => void;
}) {
  const tx = useUiText();
  const isOwned = Boolean(channel.adminLinks?.length);
  const username = String(channel.username || "").replace(/^@/, "").trim();

  return (
    <ChannelActionsMenu
      channel={channel}
      currencySettings={currencySettings}
      archived={Boolean(channel.archivedAt)}
      canArchive={isOwned}
      canConfigure={Boolean(onSync)}
      onRestore={onRestore ? () => onRestore(channel.id) : undefined}
      onArchive={onArchive ? () => onArchive(channel.id) : undefined}
      onDelete={onDelete ? () => onDelete(channel) : undefined}
    >
      {isOwned ? (
        <ChannelMenuLink
          label={tx("Open channel")}
          href={`/telegram/channels/${channel.id}`}
          icon={<ArrowUpRight size={17} />}
        />
      ) : null}
      {isOwned && !channel.archivedAt && onSync ? (
        <ChannelMenuAction
          label={tx("Sync channel")}
          icon={<RefreshCw size={17} />}
          onClick={() => onSync(channel)}
        />
      ) : null}
      {!isOwned && username && !channel.archivedAt && onRefreshPublicData ? (
        <ChannelMenuAction
          label={tx("Refresh public data")}
          icon={<RefreshCw size={17} />}
          onClick={() => onRefreshPublicData(username)}
        />
      ) : null}
      {isOwned && !channel.archivedAt && channel.preview?.canPostMessages ? (
        <ChannelMenuLink
          label={tx("Posts")}
          href={buildTelegramPostsUrl({
            channelId: channel.id,
            postView: "editor",
          })}
          icon={<Send size={17} />}
        />
      ) : null}
    </ChannelActionsMenu>
  );
}
