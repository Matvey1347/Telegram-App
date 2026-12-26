"use client";

import { useMemo, useState } from "react";
import type { TelegramChannel } from "@/lib/api";
import { EmptyState, ErrorState, LoadingState, MasonryGrid } from "@/components/ui/primitives";
import { ChannelCardV2, ChannelRowV2 } from "./channel-card-v2";
import { type ChannelSort, channelFigures, type SortDirection, sortChannels } from "./channel-figures";
import { type ChannelActions, ChannelMenuV2 } from "./channel-menu-v2";
import { type ChannelView, ChannelWindowsV2 } from "./channel-windows-v2";
import styles from "./channels-v2.module.css";
import { useBrief } from "./use-brief";
import { useChannelText } from "./use-channel-text";

export function ChannelListV2({ channels, loading, failed, sort, direction, ...actions }: {
  channels: readonly TelegramChannel[];
  loading: boolean;
  failed: boolean;
  sort: ChannelSort;
  /** The usual order of the field when it is not given. */
  direction?: SortDirection;
} & ChannelActions) {
  const { t, num, subscribers, channels: count } = useChannelText();
  const [brief, toggleBrief] = useBrief("channels");
  const [opened, setOpened] = useState<{ id: string; view: ChannelView }>();
  const sorted = useMemo(() => sortChannels(channels, sort, direction), [channels, sort, direction]);
  const total = useMemo(() => {
    const known = channels.flatMap((channel) => channelFigures(channel).subscribers ?? []);
    return known.length ? known.reduce((sum, value) => sum + value, 0) : null;
  }, [channels]);
  // Looked up on every render: a channel that was deleted closes its window by itself.
  const open = channels.find((channel) => channel.id === opened?.id);
  const onOpen = ({ id }: TelegramChannel, view: ChannelView) => setOpened({ id, view });
  if (loading) return <LoadingState />;
  if (failed) return <ErrorState text={t("Не удалось загрузить каналы", "Failed to load channels")} />;
  if (!channels.length) return <EmptyState text={t("Каналов пока нет", "No channels yet")} />;
  return (
    <>
      <div className={styles.summary}>
        <h2>{total == null ? t("нет данных", "no data") : num(total)} <small>{subscribers(total ?? 0)}, {count(channels.length)}</small></h2>
        <button type="button" className={styles.link} onClick={toggleBrief}>{brief ? t("Подробно", "Detailed") : t("Кратко", "Brief")}</button>
      </div>
      {brief
        ? <div>{sorted.map((channel) => <ChannelRowV2 key={channel.id} channel={channel} onOpen={onOpen} menu={<ChannelMenuV2 channel={channel} onOpen={onOpen} {...actions} />} />)}</div>
        : <div className={styles.columns}><MasonryGrid className={styles.cards}>{sorted.map((channel) => <ChannelCardV2 key={channel.id} channel={channel} onOpen={onOpen} {...actions} />)}</MasonryGrid></div>}
      {open && opened ? <ChannelWindowsV2 key={open.id} channel={open} view={opened.view} {...actions} onClose={() => setOpened(undefined)} /> : null}
    </>
  );
}
