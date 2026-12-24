"use client";

import { useMemo, useState } from "react";
import type { TelegramChannel } from "@/lib/api";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/primitives";
import { ChannelCardV2, ChannelRowV2 } from "./channel-card-v2";
import { type ChannelSort, channelFigures, sortChannels } from "./channel-figures";
import { ChannelWindowV2, type ChannelWindowActions } from "./channel-window-v2";
import styles from "./channels-v2.module.css";
import { useChannelText } from "./use-channel-text";

export function ChannelListV2({ channels, loading, failed, archive, sort, ...actions }: {
  channels: readonly TelegramChannel[];
  loading: boolean;
  failed: boolean;
  archive: boolean;
  sort: ChannelSort;
} & ChannelWindowActions) {
  const { t, num, subscribers, channels: count } = useChannelText();
  const [brief, setBrief] = useState(false);
  const [openId, setOpenId] = useState<string>();
  const sorted = useMemo(() => sortChannels(channels, sort), [channels, sort]);
  const total = useMemo(() => {
    const known = channels.flatMap((channel) => channelFigures(channel).subscribers ?? []);
    return known.length ? known.reduce((sum, value) => sum + value, 0) : null;
  }, [channels]);
  // Looked up on every render: a channel that was deleted or archived closes its window by itself.
  const open = channels.find((channel) => channel.id === openId);
  const Item = brief ? ChannelRowV2 : ChannelCardV2;
  if (loading) return <LoadingState />;
  if (failed) return <ErrorState text={t("Не удалось загрузить каналы", "Failed to load channels")} />;
  if (!channels.length) return <EmptyState text={archive ? t("В архиве пусто", "The archive is empty") : t("Каналов пока нет", "No channels yet")} />;
  return (
    <>
      <div className={styles.summary}>
        <h2>{total == null ? t("нет данных", "no data") : num(total)} <small>{subscribers(total ?? 0)}, {count(channels.length)}</small></h2>
        <button type="button" className={styles.link} onClick={() => setBrief(!brief)}>{brief ? t("Подробно", "Detailed") : t("Кратко", "Brief")}</button>
      </div>
      <div className={brief ? undefined : styles.cards}>
        {sorted.map((channel) => <Item key={channel.id} channel={channel} onOpen={({ id }) => setOpenId(id)} />)}
      </div>
      {open ? <ChannelWindowV2 key={open.id} channel={open} {...actions} onClose={() => setOpenId(undefined)} /> : null}
    </>
  );
}
