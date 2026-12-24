"use client";

import { ChevronRight } from "lucide-react";
import type { TelegramChannel } from "@/lib/api";
import { channelFigures } from "./channel-figures";
import { autopilotSay, ChannelAvatarV2, contentSay, Meter, MonthChange, PaybackBar, PriceGrid } from "./channel-parts";
import styles from "./channels-v2.module.css";
import { useChannelText } from "./use-channel-text";

type Props = { channel: TelegramChannel; onOpen: (channel: TelegramChannel) => void };

/** People, payback, a price per format, content horizon and autopilot. Everything else is in the channel window. */
export function ChannelCardV2({ channel, onOpen }: Props) {
  const text = useChannelText();
  const figures = channelFigures(channel);
  return (
    <button type="button" className={styles.card} onClick={() => onOpen(channel)}>
      <span className={styles.top}>
        <ChannelAvatarV2 channel={channel} />
        <span className={styles.grow}>
          <b className={styles.name}>{channel.title}</b>
          <small>{text.count(figures.subscribers)}{figures.month ? <>, <MonthChange month={figures.month} text={text} /></> : null}</small>
        </span>
        <ChevronRight size={18} aria-hidden />
      </span>
      <PaybackBar payback={figures.payback} currency={figures.currency} text={text} />
      <PriceGrid figures={figures} text={text} />
      <small className={styles.foot}>
        <span data-tone={figures.contentLow ? "low" : undefined}>{contentSay(figures, text)}</span>
        <span>{autopilotSay(figures, text)}</span>
      </small>
    </button>
  );
}

/** The same channel as one line: the brief view, and the channels of a network. */
export function ChannelRowV2({ channel, onOpen }: Props) {
  const text = useChannelText();
  const { t, num, count, money } = text;
  const figures = channelFigures(channel);
  const { payback } = figures;
  const day = figures.prices.find((price) => price.key === "h24");
  const content = <span key="content" data-tone={figures.contentLow ? "low" : undefined}>{contentSay(figures, text)}</span>;
  return (
    <button type="button" className={styles.row} onClick={() => onOpen(channel)}>
      <ChannelAvatarV2 channel={channel} />
      <span className={styles.grow}>
        <span className={styles.line}><span className={styles.name}>{channel.title}</span><b>{count(figures.subscribers)}</b></span>
        <span className={styles.facts}>
          <MonthChange month={figures.month} text={text} />
          {figures.contentLow ? content : null}
          {day?.price ? <span>1/24: {money(day.price, figures.priceCurrency)}</span> : null}
          {figures.contentLow ? null : content}
        </span>
        <span className={styles.line}>
          <Meter payback={payback} label={t("Окупаемость", "Payback")} />
          <small>
            {payback.state === "percent" ? t(`окупилось ${num(payback.percent)}%`, `${num(payback.percent)}% paid back`)
              : payback.state === "none" ? t("вложений не было", "nothing invested") : t("нет данных", "no data")}
          </small>
        </span>
      </span>
    </button>
  );
}
