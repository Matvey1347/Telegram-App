"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { telegramChannelNetworksApi, type TelegramChannelNetwork } from "@/lib/api";
import { telegramChannelNetworkKeys } from "@/lib/query-keys";
import { Modal } from "@/components/ui/v2/primitives";
import { audienceUnitCosts } from "../audience-unit-costs";
import { ChannelDynamicsSkeleton } from "../channel-dynamics-skeleton";
import { TelegramDynamicsModal } from "../telegram-dynamics-modal";
import { paybackOf, pricesOf } from "./channel-figures";
import { ActionRow, Block, Fact, PaybackBar, PriceGrid } from "./channel-parts";
import { networkName } from "./network-name";
import styles from "./channels-v2.module.css";
import { TrafficBlockV2 } from "./traffic-block-v2";
import type { ChannelText } from "./use-channel-text";

const TrafficModal = dynamic(() => import("../channel-traffic-attribution-modal").then((module) => module.TrafficAttributionModal), { ssr: false, loading: () => null });
const HistoryPanel = dynamic(() => import("../telegram-performance-history-panel").then((module) => module.TelegramPerformanceHistoryPanel), { ssr: false, loading: () => <ChannelDynamicsSkeleton /> });

/** Every figure of the old network card, by the same formulas. */
export function NetworkFiguresV2({ network, text, onEdit, onClose }: { network: TelegramChannelNetwork; text: ChannelText; onEdit?: () => void; onClose: () => void }) {
  const { t, num, money } = text;
  const [open, setOpen] = useState<"sources" | "charts">();
  const { id, summary } = network;
  const name = networkName(network, text);
  const economics = summary.assetEconomics;
  const pricing = economics?.formatPricing;
  const currency = economics?.currency || summary.currency || "USD";
  const payback = paybackOf(economics);
  const costs = audienceUnitCosts({ invested: economics?.invested, subscribers: summary.totalSubscribers, pending: summary.totalPendingSubscribers, active: summary.activeSubscribersEstimate });
  const traffic = summary.trafficAttribution?.sources.length ? summary.trafficAttribution : null;
  const rateNote = economics?.rateNote || pricing?.rateNote || summary.rateNote;
  const none = t("нет данных", "no data");
  const sum = (value: number | null | undefined, whole = false) => (value == null ? none : money(value, currency, whole));
  const percent = (value: number | null) => (value == null ? none : `${num(value, 1)}%`);
  return (
    <Modal open title={name} closeLabel={t("Закрыть", "Close")} onClose={onClose}>
      <div className={styles.sheet}>
        <PaybackBar payback={payback} currency={currency} text={text} />
        {economics?.conversionUnavailable || rateNote ? <p className={styles.note} data-tone="low">{t("Часть сумм нельзя перевести: нет курса валюты.", "Some amounts cannot be converted: the exchange rate is missing.")}</p> : null}
        <Block title={t("Аудитория", "Audience")}>
          <Fact label={t("Каналов", "Channels")}>{num(summary.channelsCount)}</Fact>
          <Fact label={t("Подписчики", "Subscribers")}>{num(summary.totalSubscribers)}</Fact>
          <Fact label={t("Активные", "Active readers")}>{num(summary.activeSubscribersEstimate)}</Fact>
          <Fact label={t("Ждут вступления", "Waiting to join")}>{summary.pendingJoinRequestsCount == null ? none : num(summary.pendingJoinRequestsCount)}</Fact>
          <Fact label={t("Смотрят", "View rate")}>{percent(summary.viewRate)}</Fact>
          <Fact label={t("Реагируют", "Reaction rate")}>{percent(summary.reactionRate)}</Fact>
        </Block>
        <Block title={t("Деньги", "Money")}>
          <Fact label={t("Заработано", "Earned")}>{sum(payback.earned, true)}</Fact>
          <Fact label={t("Потрачено", "Spent")}>{payback.spent ? sum(payback.spent, true) : none}</Fact>
          {economics?.purchasePrice ? <>
            <Fact label={t("в том числе покупка каналов", "including purchases")}>{sum(economics.purchasePrice, true)}</Fact>
            <Fact label={t("в том числе реклама", "including ads")}>{sum(economics.adSpend ?? 0, true)}</Fact>
          </> : null}
          <Fact label={t("Цена подписчика", "Cost per subscriber")}>{sum(costs.subscriber)}</Fact>
          <Fact label={t("Цена активного", "Cost per active reader")}>{sum(costs.active)}</Fact>
          <Fact label="CPM">{pricing?.cpm == null ? none : money(pricing.cpm, pricing.currency)}</Fact>
        </Block>
        {pricing ? <><h3 className={styles.heading}>{t("Цены за рекламу", "Ad prices")}</h3><PriceGrid figures={{ prices: pricesOf(pricing), priceCurrency: pricing.currency }} text={text} format={money} /></> : null}
        {traffic ? <TrafficBlockV2 traffic={traffic} trend={traffic.observedAudience ?? summary.audienceTrend} text={text} /> : null}
        {onEdit ? <ActionRow title={t("Название, значок и описание", "Name, icon and description")} onClick={onEdit} /> : null}
        {traffic ? <ActionRow title={t("Источники и ссылки", "Sources and links")} caption={t("привлечено, удержано, потеряно, расход", "acquired, kept, lost, spent")} onClick={() => setOpen("sources")} /> : null}
        <ActionRow title={t("Графики", "Charts")} caption={t("рост, просмотры, окупаемость", "growth, views, payback")} onClick={() => setOpen("charts")} />
        <ActionRow title={t("По каналам", "By channel")} caption={t("расход, CPA и оценка каждого канала", "spend, CPA and rating of each channel")} href={`/telegram-channel-networks/${id}`} />
      </div>
      {open === "sources" ? (
        <TrafficModal title={name} queryKey={telegramChannelNetworkKeys.trafficAttribution(id)} queryFn={() => telegramChannelNetworksApi.trafficAttribution(id)} onClose={() => setOpen(undefined)} />
      ) : null}
      <TelegramDynamicsModal open={open === "charts"} onClose={() => setOpen(undefined)} title={name}>
        <HistoryPanel scopeLabel="network" queryKey={(range) => telegramChannelNetworkKeys.performanceHistory(id, range)} queryFn={(range) => telegramChannelNetworksApi.performanceHistory(id, range)}
          fallbackPaybackPercent={economics?.paybackPercent} fallbackAdsLeft={economics?.estimatedAdsRemaining} />
      </TelegramDynamicsModal>
    </Modal>
  );
}
