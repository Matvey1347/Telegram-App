import type { TelegramChannelAudienceTrend, TelegramChannelTrafficAttributionPreview, TelegramPendingJoinRequestsCount } from "@telegram-system/shared";
import { audienceBalance } from "../audience-balance";
import { Block, Fact, toneOf } from "./channel-parts";
import type { ChannelText } from "./use-channel-text";

/** ", 1 Feb – 3 Mar" for a block title; an open or unknown period never gets invented dates. */
export function periodSay(startsAt: string | null | undefined, endsAt: string | null | undefined, { t, day }: ChannelText) {
  if (!startsAt) return "";
  return endsAt ? `, ${day(startsAt)} – ${day(endsAt)}` : `, ${t("с", "since")} ${day(startsAt)}`;
}

/**
 * Where people came from and how many left: a channel or a network.
 * Three figures with three different periods, so each block names its own:
 * the counters between two snapshots, the links' reporting window, and paid ads over all time.
 */
export function TrafficBlockV2({ traffic, trend, requests, text }: {
  traffic: TelegramChannelTrafficAttributionPreview;
  trend?: TelegramChannelAudienceTrend | null;
  requests?: TelegramPendingJoinRequestsCount;
  text: ChannelText;
}) {
  const { t, num, signed, money } = text;
  const balance = audienceBalance(trend, requests);
  const period = traffic.attributionPeriod;
  // Only the lifetime aggregate: the top-level cost covers the reporting window.
  const paid = traffic.allTimePaid;
  // The zero request baseline stands in for snapshots that stored none; with no snapshot at all there is nothing to compare.
  const hasBase = balance.totalPrevious != null || trend?.metrics.pendingJoinRequests?.previous != null;
  const requestChange = hasBase ? balance.joinRequestChange : null;
  const none = t("нет данных", "no data");
  const change = (value: number | null) => (value == null ? none : signed(value));
  return (
    <>
      <Block title={`${t("Изменение аудитории", "Audience change")}${periodSay(trend?.baselineAt, trend?.currentAt, text)}`}>
        <Fact label={t("Подписчики", "Subscribers")} tone={toneOf(balance.subscriberChange)}>{change(balance.subscriberChange)}</Fact>
        <Fact label={t("Заявки", "Join requests")} tone={toneOf(requestChange)}>{change(requestChange)}</Fact>
        <Fact label={t("Итого", "Total")} tone={toneOf(balance.totalChange)}>{change(balance.totalChange)}</Fact>
      </Block>
      <Block title={`${t("Откуда люди", "Where people come from")}${periodSay(period?.startsAt, period?.endsAt, text)}`}>
        <Fact label={t("Пришли по ссылкам", "Came through links")} tone="good">{signed(traffic.acquired)}</Fact>
        {/* Despite the field name it also counts withdrawn join requests. */}
        <Fact label={t("Ушло", "Lost")}>{num(traffic.unsubscribed)}</Fact>
      </Block>
      <Block title={t("Платная реклама за всё время", "Paid ads, all time")}>
        <Fact label={t("Цена оставшегося подписчика или заявки", "Cost per kept subscriber or request")}>{paid?.retainedSubscriberCost == null ? none : money(paid.retainedSubscriberCost, traffic.currency)}</Fact>
      </Block>
    </>
  );
}
