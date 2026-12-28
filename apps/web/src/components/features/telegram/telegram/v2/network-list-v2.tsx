"use client";

import { useMemo } from "react";
import { Eye, Smile, UserPlus } from "lucide-react";
import type { TelegramChannel, TelegramChannelNetwork } from "@/lib/api";
import { IconAvatar } from "@/components/icons/icon-avatar";
import { EmptyState, ErrorState, LoadingState, MasonryGrid } from "@/components/ui/primitives";
import { channelSpend } from "../channel-economics-summary";
import { sortNetworksBySize } from "../telegram-overview-cards";
import { paybackOf, pricesOf } from "./channel-figures";
import { ChannelMoneyV2 } from "./channel-money-v2";
import { ChannelAvatarV2, Meter, MonthChange, paidBackSay, PriceGrid } from "./channel-parts";
import type { ChannelActions } from "./channel-menu-v2";
import styles from "./channels-v2.module.css";
import { type NetworkActions, type NetworkCandidate, NetworkWindowV2 } from "./network-window-v2";
import { networkName } from "./network-name";
import { periodSay } from "./traffic-block-v2";
import { useBrief } from "./use-brief";
import { useChannelText } from "./use-channel-text";

function NetworkPreview({ network }: { network: TelegramChannelNetwork }) {
  return network.iconPresentation
    ? <span aria-hidden><IconAvatar decorative icon={network.iconPresentation} size="lg" bordered={false} plain /></span>
    : <Mosaic channels={network.channels} />;
}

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

function DefaultLabels({ network }: { network: TelegramChannelNetwork }) {
  const { t } = useChannelText();
  return <>
    {network.isDefaultForVp ? <span className={styles.requests} title={t("По умолчанию для ВП", "Default for mutual promotions")} aria-label={t("По умолчанию для ВП", "Default for mutual promotions")}>{t("ВП", "MP")}</span> : null}
    {network.isDefaultForLeads ? <span className={styles.requests} title={t("По умолчанию для заливов", "Default for lead deals")} aria-label={t("По умолчанию для заливов", "Default for lead deals")}>{t("Залив", "Leads")}</span> : null}
  </>;
}

function NetworkRowV2({ network, onOpen }: { network: TelegramChannelNetwork; onOpen: () => void }) {
  const text = useChannelText();
  const { t, num, subscribers, channels } = text;
  const { summary } = network;
  const payback = paybackOf(summary.assetEconomics);
  const traffic = summary.trafficAttribution?.sources.length ? summary.trafficAttribution : null;
  return (
    <button type="button" className={styles.row} onClick={onOpen}>
      <NetworkPreview network={network} />
      <span className={styles.grow}>
        <span className={styles.line}>
          <span className={styles.networkTitle}>
            <span className={styles.name}>{networkName(network, text)}</span><DefaultLabels network={network} />
          </span>
          <b>{num(summary.totalSubscribers)}</b>
        </span>
        <span className={styles.line}>
          <span className={styles.facts} data-wrap>
            {!network.iconPresentation && <span>{channels(summary.channelsCount)}</span>}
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

/** The big figures of a channel card, summed over the network. */
function NetworkCardV2({ network, onOpen }: { network: TelegramChannelNetwork; onOpen: () => void }) {
  const text = useChannelText();
  const { say, t, num, plural, channels } = text;
  const { summary } = network;
  const economics = summary.assetEconomics;
  const pricing = economics?.formatPricing;
  const currency = economics?.currency || summary.currency || "USD";
  const payback = paybackOf(economics);
  const figures = { payback, currency, purchase: channelSpend(economics?.purchasePrice, 0), adSpend: channelSpend(0, economics?.adSpend) };
  const traffic = summary.trafficAttribution?.sources.length ? summary.trafficAttribution : null;
  const pending = summary.pendingJoinRequestsCount;
  const rates = [[Eye, "channelsV2.viewRate", summary.viewRate], [Smile, "channelsV2.reactionRate", summary.reactionRate]] as const;
  const name = networkName(network, text);
  return (
    <article className={styles.card}>
      <div className={styles.top}>
        <NetworkPreview network={network} />
        <div className={styles.grow}>
          <div className={styles.networkTitle}>
            <button type="button" title={name} className={`${styles.name} ${styles.open}`} onClick={onOpen}>{name}</button>
            <DefaultLabels network={network} />
          </div>
          <small className={styles.figures}>
            <span>{num(summary.totalSubscribers)}</span>
            {pending == null ? null : (
              <span className={styles.requests}>
                <UserPlus size={13} aria-hidden />
                {num(pending)} {say(plural(pending, ["channelsV2.requestOne", "channelsV2.requestFew", "channelsV2.requestMany"], ["channelsV2.requestOne", "channelsV2.requestMany"]) as "channelsV2.requestOne")}
              </span>
            )}
          </small>
        </div>
      </div>
      <small className={`${styles.figures} ${styles.activity}`}>
        <MonthChange month={summary.audienceTrend?.metrics.subscribers ?? null} text={text} />
        {rates.map(([Icon, label, value]) => (value == null ? null : (
          <span key={label} className={styles.figure}><Icon size={13} aria-hidden /><span className="sr-only">{say(label)}: </span>{num(value, 1)}%</span>
        )))}
      </small>
      <ChannelMoneyV2 figures={figures} text={text} />
      {economics?.conversionUnavailable || economics?.rateNote || pricing?.rateNote || summary.rateNote
        ? <small className={styles.warning} data-tone="low">{say("channelsV2.noRate")}</small> : null}
      <PriceGrid figures={{ prices: pricesOf(pricing), priceCurrency: pricing?.currency || currency }} text={text} format={text.money} />
      <small className={styles.foot}>
        {!network.iconPresentation && <span>{channels(summary.channelsCount)}</span>}
        {traffic ? <span>{t("ушло", "lost")} {num(traffic.unsubscribed)}{periodSay(traffic.attributionPeriod?.startsAt, traffic.attributionPeriod?.endsAt, text)}</span> : null}
      </small>
    </article>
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
  channelActions: ChannelActions;
} & NetworkActions) {
  const { say, t, num, plural } = useChannelText();
  const [brief, toggleBrief] = useBrief("networks");
  const sorted = useMemo(() => sortNetworksBySize(networks), [networks]);
  // Looked up on every render: a deleted network closes its window by itself.
  const open = networks.find((network) => network.id === openId);
  if (loading) return <LoadingState />;
  if (failed) return <ErrorState text={t("Не удалось загрузить сети", "Failed to load networks")} />;
  if (!networks.length) return <EmptyState text={t("Сетей пока нет", "No networks yet")} />;
  return (
    <>
      <div className={styles.summary}>
        <h2>{num(networks.length)} <small>{say(plural(networks.length, ["channelsV2.networkOne", "channelsV2.networkFew", "channelsV2.networkMany"], ["channelsV2.networkOne", "channelsV2.networkMany"]) as "channelsV2.networkOne")}</small></h2>
        <button type="button" className={styles.link} onClick={toggleBrief}>{brief ? t("Подробно", "Detailed") : t("Кратко", "Brief")}</button>
      </div>
      {brief
        ? <div>{sorted.map((network) => <NetworkRowV2 key={network.id} network={network} onOpen={() => onOpen(network.id)} />)}</div>
        : <div className={styles.columns}><MasonryGrid className={styles.cards}>{sorted.map((network) => <NetworkCardV2 key={network.id} network={network} onOpen={() => onOpen(network.id)} />)}</MasonryGrid></div>}
      {open ? <NetworkWindowV2 key={open.id} network={open} channels={channels} candidates={candidates} channelActions={channelActions} {...actions} onClose={() => onOpen(undefined)} /> : null}
    </>
  );
}
