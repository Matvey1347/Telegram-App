"use client";

import { useState } from "react";
import { ChartNoAxesCombined, Settings, Trash2, Waypoints } from "lucide-react";
import type { TelegramChannel } from "@/lib/api";
import { CardActionsMenu, CardMenuAction } from "@/components/ui/card-actions-menu";
import type { TelegramChannelCatalogCardProps } from "../telegram-channel-catalog-card";
import type { ChannelView } from "./channel-windows-v2";
import styles from "./channels-v2.module.css";
import { ConfirmDeleteV2 } from "./confirm-delete-v2";
import { useChannelText } from "./use-channel-text";
import { channelName } from "@/lib/channel-name";

/** What may be done with a channel; a left out handler hides its action (no permission), and without `canEdit` there are no settings. */
export type ChannelActions = Omit<TelegramChannelCatalogCardProps, "channel"> & { canEdit?: boolean };
export type OpenChannel = (channel: TelegramChannel, view: ChannelView) => void;

/** «⋮» of a channel: its three windows and, under a line, deleting. */
export function ChannelMenuV2({ channel, onOpen, canEdit, onDelete }: { channel: TelegramChannel; onOpen: OpenChannel } & ChannelActions) {
  const text = useChannelText();
  const { say, t } = text;
  const [deleting, setDeleting] = useState(false);
  const item = styles.item;
  return (
    <>
      <CardActionsMenu keyboard label={say("channelsV2.actionsFor", { title: channelName(channel.title) })} triggerClassName={styles.dots}>
        <CardMenuAction className={item} label={say("channelsV2.statistics")} icon={<ChartNoAxesCombined size={17} />} onClick={() => onOpen(channel, "stats")} />
        <CardMenuAction className={item} label={say("channelsV2.trafficSources")} icon={<Waypoints size={17} />} onClick={() => onOpen(channel, "sources")} />
        {canEdit ? <CardMenuAction className={item} label={say("channelsV2.channelSettings")} icon={<Settings size={17} />} onClick={() => onOpen(channel, "settings")} /> : null}
        {onDelete ? <div role="separator" className={styles.separator} /> : null}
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
