"use client";

import { useState } from "react";
import { ArrowUpRight, ChartNoAxesCombined, RefreshCw, Send, Settings, Trash2, Waypoints } from "lucide-react";
import type { TelegramChannel } from "@/lib/api";
import { CardActionsMenu, CardMenuAction, CardMenuLink } from "@/components/ui/card-actions-menu";
import { buildTelegramPostsUrl } from "@/lib/features/telegram/telegram-posts-url";
import type { TelegramChannelCatalogCardProps } from "../telegram-channel-catalog-card";
import type { ChannelView } from "./channel-windows-v2";
import styles from "./channels-v2.module.css";
import { ConfirmDeleteV2 } from "./confirm-delete-v2";
import { useChannelText } from "./use-channel-text";
import { channelName } from "@/lib/channel-name";

/** What may be done with a channel; a left out handler hides its action (no permission), and without `canEdit` there are no settings. */
export type ChannelActions = Omit<TelegramChannelCatalogCardProps, "channel"> & { canEdit?: boolean };
export type OpenChannel = (channel: TelegramChannel, view: ChannelView) => void;

/** «⋮» of a channel: its three windows and, under a line, the rare actions of the classic menu. */
export function ChannelMenuV2({ channel, onOpen, canEdit, onSync, onDelete, onRefreshPublicData }: { channel: TelegramChannel; onOpen: OpenChannel } & ChannelActions) {
  const text = useChannelText();
  const { say, t } = text;
  const [deleting, setDeleting] = useState(false);
  const owned = Boolean(channel.adminLinks?.length);
  const username = channel.username?.replace(/^@/, "").trim();
  const item = styles.item;
  return (
    <>
      <CardActionsMenu keyboard label={say("channelsV2.actionsFor", { title: channelName(channel.title) })} triggerClassName={styles.dots}>
        <CardMenuAction className={item} label={say("channelsV2.statistics")} icon={<ChartNoAxesCombined size={17} />} onClick={() => onOpen(channel, "stats")} />
        <CardMenuAction className={item} label={say("channelsV2.trafficSources")} icon={<Waypoints size={17} />} onClick={() => onOpen(channel, "sources")} />
        {canEdit ? <CardMenuAction className={item} label={say("channelsV2.channelSettings")} icon={<Settings size={17} />} onClick={() => onOpen(channel, "settings")} /> : null}
        {owned || username || onDelete ? <div role="separator" className={styles.separator} /> : null}
        {owned ? <CardMenuLink className={item} label={say("channelsV2.channelPage")} href={`/telegram/channels/${channel.id}`} icon={<ArrowUpRight size={17} />} /> : null}
        {owned && channel.preview?.canPostMessages ? (
          <CardMenuLink className={item} label={say("channelsV2.channelPosts")} href={buildTelegramPostsUrl({ channelId: channel.id, postView: "editor" })} icon={<Send size={17} />} />
        ) : null}
        {owned ? <CardMenuAction className={item} label={say("channelsV2.syncChannel")} icon={<RefreshCw size={17} />} onClick={() => onSync(channel)} /> : null}
        {!owned && username && onRefreshPublicData ? (
          <CardMenuAction className={item} label={say("channelsV2.refreshPublic")} icon={<RefreshCw size={17} />} onClick={() => onRefreshPublicData(username)} />
        ) : null}
        {username ? <CardMenuLink newTab className={item} label={say("channelsV2.openInTelegram")} href={`https://t.me/${username}`} icon={<ArrowUpRight size={17} />} /> : null}
        {onDelete ? <CardMenuAction danger className={item} label={say("channelsV2.deleteChannel")} icon={<Trash2 size={17} />} onClick={() => setDeleting(true)} /> : null}
      </CardActionsMenu>
      {deleting && onDelete ? (
        <ConfirmDeleteV2 title={t(`Удалить канал «${channelName(channel.title)}»?`, `Delete the channel “${channelName(channel.title)}”?`)}
          note={t("Вместе с ним удалятся его кампании, промо, пригласительные ссылки и статистика.", "Its campaigns, promos, invite links and stats are deleted with it.")}
          text={text} onKeep={() => setDeleting(false)} onDelete={() => onDelete(channel)} />
      ) : null}
    </>
  );
}
