"use client";

import { useMemo } from "react";
import type { TelegramChannel, TelegramChannelNetwork } from "@/lib/api";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/primitives";
import { sortNetworksBySize } from "../telegram-overview-cards";
import { paybackOf } from "./channel-figures";
import { ChannelAvatarV2, Meter, MonthChange, paidBackSay } from "./channel-parts";
import type { ChannelWindowActions } from "./channel-window-v2";
import styles from "./channels-v2.module.css";
import { type NetworkActions, type NetworkCandidate, NetworkWindowV2 } from "./network-window-v2";
import { networkName } from "./network-name";
import { periodSay } from "./traffic-block-v2";
import { useChannelText } from "./use-channel-text";

/** Up to four photos of the network's channels; more than four end with a counter. */
function Mosaic({ channels }: { channels: TelegramChannelNetwork["channels"] }) {
  const shown = channels.slice(0, channels.length > 4 ? 3 : 4);
  if (shown.length < 2) return <ChannelAvatarV2 channel={shown[0] ?? { title: "" }} />;
  return (
    <span aria-hidden className={styles.mosaic} data-three={channels.length === 3}>
      {shown.map((channel) => <ChannelAvatarV2 key={channel.id} channel={channel} />)}
      {channels.length > 4 ? <b>+{channels.length - 3}</b> : null}
    </span>
  );
}

function NetworkRowV2({ network, onOpen }: { network: TelegramChannelNetwork; onOpen: () => void }) {
  const text = useChannelText();
  const { t, num, subscribers, channels } = text;
  const { summary } = network;
  const payback = paybackOf(summary.assetEconomics);
  const traffic = summary.trafficAttribution?.sources.length ? summary.trafficAttribution : null;
  return (
    <button type="button" className={styles.row} onClick={onOpen}>
      <Mosaic channels={network.channels} />
      <span className={styles.grow}>
        <span className={styles.line}>
          <span className={styles.name}>
            {network.iconPresentation ? <IconAvatar decorative icon={network.iconPresentation} size="xs" bordered={false} className={styles.emoji} /> : null}
            {networkName(network, text)}
          </span>
          <b>{num(summary.totalSubscribers)}</b>
        </span>
        <span className={styles.line}>
          <span className={styles.facts} data-wrap>
            <span>{channels(summary.channelsCount)}</span>
            <MonthChange month={summary.audienceTrend?.metrics.subscribers ?? null} text={text} />
            {traffic ? <span>{t("ушло", "lost")} {num(traffic.unsubscribed)}{periodSay(traffic.attributionPeriod?.startsAt, traffic.attributionPeriod?.endsAt, text)}</span> : null}
          </span>
          <small data-auto>{subscribers(summary.totalSubscribers)}</small>
        </span>
        <span className={styles.line}>
          <Meter payback={payback} label={t("Окупаемость", "Payback")} />
          <small>{paidBackSay(payback, text)}</small>
        </span>
      </span>
    </button>
  );
}

export function NetworkListV2({ networks, loading, failed, openId, onOpen, channels, candidates, channelActions, ...actions }: {
  networks: TelegramChannelNetwork[];
  loading: boolean;
  failed: boolean;
  openId?: string;
  onOpen: (id: string | undefined) => void;
  /** The channel list; it is loaded once a network is opened. */
  channels?: readonly TelegramChannel[];
  candidates?: readonly NetworkCandidate[];
  channelActions: ChannelWindowActions;
} & NetworkActions) {
  const { t } = useChannelText();
  const sorted = useMemo(() => sortNetworksBySize(networks), [networks]);
  // Looked up on every render: a deleted network closes its window by itself.
  const open = networks.find((network) => network.id === openId);
  if (loading) return <LoadingState />;
  if (failed) return <ErrorState text={t("Не удалось загрузить сети", "Failed to load networks")} />;
  if (!networks.length) return <EmptyState text={t("Сетей пока нет", "No networks yet")} />;
  return (
    <>
      {sorted.map((network) => <NetworkRowV2 key={network.id} network={network} onOpen={() => onOpen(network.id)} />)}
      {open ? <NetworkWindowV2 key={open.id} network={open} channels={channels} candidates={candidates} channelActions={channelActions} {...actions} onClose={() => onOpen(undefined)} /> : null}
    </>
  );
}
