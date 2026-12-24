"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import type { TelegramChannel } from "@/lib/api";
import { audienceBalance } from "../audience-balance";
import { audienceUnitCosts } from "../audience-unit-costs";
import { ChannelDynamicsSkeleton } from "../channel-dynamics-skeleton";
import { TelegramDynamicsModal } from "../telegram-dynamics-modal";
import type { ChannelFigures } from "./channel-figures";
import { ActionRow, Block, Fact, toneOf } from "./channel-parts";
import type { ChannelText } from "./use-channel-text";

const TrafficModal = dynamic(() => import("../channel-traffic-attribution-modal").then((module) => module.ChannelTrafficAttributionModal), { ssr: false, loading: () => null });
const HistoryPanel = dynamic(() => import("../channel-performance-history-panel").then((module) => module.ChannelPerformanceHistoryPanel), { ssr: false, loading: () => <ChannelDynamicsSkeleton /> });

/** The figures of the old card, by the same formulas. Longer periods are in the windows below. */
export function ChannelNumbersV2({ channel, figures, text }: { channel: TelegramChannel; figures: ChannelFigures; text: ChannelText }) {
  const { t, num, signed, money, day } = text;
  const [open, setOpen] = useState<"sources" | "charts">();
  const { preview } = channel;
  const { currency, month, payback, owned } = figures;
  const financial = preview?.financialSummary;
  const economics = preview?.displayAssetEconomics ?? financial?.assetEconomics;
  const audience = preview?.audience;
  const traffic = preview?.trafficAttribution;
  const reach = preview?.audienceTrend?.metrics.reach?.percentChange;
  const costs = audienceUnitCosts({
    invested: economics?.invested,
    subscribers: audience?.subscribersCount ?? channel.currentSubscribersCount,
    pending: financial?.totalPendingSubscribers,
    active: financial?.activeSubscribersEstimate ?? audience?.activeSubscribersEstimate,
  });
  const observed = traffic?.observedAudience;
  const balance = audienceBalance(observed, preview?.bookingSchedule?.pendingJoinRequests);
  const paidCpa = traffic?.allTimePaid?.retainedSubscriberCost ?? traffic?.retainedSubscriberCost;
  const cpm = preview?.displayAdBaseCpm ?? (channel.adBaseCpm == null ? null : { amount: channel.adBaseCpm, currency: channel.adBaseCurrency || currency });
  const none = t("нет данных", "no data");
  const percent = (value: number | null | undefined) => (value == null ? none : `${num(value, 1)}%`);
  const cost = (value: number | null | undefined, code = currency) => (value == null ? none : money(value, code));
  const change = (value: number | null) => (value == null ? none : signed(value));
  return (
    <>
      <Block title={t("Аудитория", "Audience")}>
        <Fact label={t("Подписчики за 30 дней", "Subscribers in 30 days")} tone={toneOf(month?.absoluteChange)}>
          {month ? `${signed(month.absoluteChange)}${month.percentChange == null ? "" : ` (${signed(month.percentChange, 1)}%)`}` : none}
        </Fact>
        <Fact label={t("Просмотры за 24 часа", "Views in 24 hours")} tone={toneOf(reach)}>{reach == null ? none : `${signed(reach, 1)}%`}</Fact>
        <Fact label={t("Смотрят", "View rate")}>{percent(audience?.viewRate)}</Fact>
        <Fact label={t("Реагируют", "Reaction rate")}>{percent(audience?.reactionRate)}</Fact>
      </Block>
      <Block title={t("Деньги", "Money")}>
        <Fact label={t("Заработано", "Earned")}>{payback.earned == null ? none : money(payback.earned, currency, true)}</Fact>
        <Fact label={t("Потрачено", "Spent")}>{payback.spent ? money(payback.spent, currency, true) : none}</Fact>
        {payback.spent && economics?.purchasePrice ? <>
          <Fact label={t("в том числе покупка канала", "including the purchase")}>{money(economics.purchasePrice, currency, true)}</Fact>
          <Fact label={t("в том числе реклама", "including ads")}>{money(economics.adSpend ?? 0, currency, true)}</Fact>
        </> : null}
        <Fact label={t("Цена подписчика", "Cost per subscriber")}>{cost(costs.subscriber)}</Fact>
        <Fact label={t("Цена активного", "Cost per active reader")}>{cost(costs.active)}</Fact>
        <Fact label="CPM">{cpm ? money(Number(cpm.amount), cpm.currency) : none}</Fact>
      </Block>
      {traffic?.sources.length ? (
        <Block title={`${t("Откуда люди", "Where people come from")}${observed ? `, ${day(observed.baselineAt)} – ${day(observed.currentAt)}` : ""}`}>
          <Fact label={t("Подписчики", "Subscribers")} tone={toneOf(balance.subscriberChange)}>{change(balance.subscriberChange)}</Fact>
          <Fact label={t("Заявки", "Join requests")} tone={toneOf(balance.joinRequestChange)}>{change(balance.joinRequestChange)}</Fact>
          <Fact label={t("Итого", "Total")} tone={toneOf(balance.totalChange)}>{change(balance.totalChange)}</Fact>
          <Fact label={t("Привлечено", "Acquired")} tone="good">{signed(traffic.acquired)}</Fact>
          <Fact label={t("Потеряно", "Lost")}>{num(traffic.unsubscribed)}</Fact>
          <Fact label={t("Цена платной заявки", "Paid request cost")}>{cost(paidCpa, traffic.currency)}</Fact>
        </Block>
      ) : null}
      {traffic?.sources.length ? <ActionRow title={t("Источники и ссылки", "Sources and links")} caption={t("привлечено, удержано, потеряно, расход", "acquired, kept, lost, spent")} onClick={() => setOpen("sources")} /> : null}
      {owned ? <ActionRow title={t("Посты и кампании", "Posts and campaigns")} caption={t("любой период, сортировка и ручная поправка", "any period, sorting and manual correction")} href={`/telegram/channels/${channel.id}`} /> : null}
      <ActionRow title={t("Графики", "Charts")} caption={t("рост, просмотры, окупаемость", "growth, views, payback")} onClick={() => setOpen("charts")} />
      {open === "sources" ? <TrafficModal channel={channel} onClose={() => setOpen(undefined)} /> : null}
      <TelegramDynamicsModal open={open === "charts"} onClose={() => setOpen(undefined)} title={channel.title}>
        <HistoryPanel channelId={channel.id} fallbackPaybackPercent={economics?.paybackPercent} fallbackAdsLeft={economics?.estimatedAdsRemaining} />
      </TelegramDynamicsModal>
    </>
  );
}
