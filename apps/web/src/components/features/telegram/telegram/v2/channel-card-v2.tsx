"use client";

import { currencyLabel } from "@/lib/features/finance/currency-label";
import { Eye, type LucideIcon, Smile, UserPlus } from "lucide-react";
import type { ReactNode } from "react";
import type { TelegramChannel } from "@/lib/api";
import { getOverallChannelSettingsCompletion } from "../channel-settings-completion";
import { ChannelSetupButton } from "../channel-setup-button";
import { channelFigures } from "./channel-figures";
import { type ChannelActions, ChannelMenuV2, type OpenChannel } from "./channel-menu-v2";
import { autopilotSay, ChannelAvatarV2, contentSay, Meter, MonthChange, paidBackSay, PaybackBar, PriceGrid } from "./channel-parts";
import styles from "./channels-v2.module.css";
import { useChannelText } from "./use-channel-text";

/** A figure said by an icon; its name is read aloud. */
function IconFigure({ icon: Icon, label, children }: { icon: LucideIcon; label: string; children: ReactNode }) {
  return <span className={styles.figure}><Icon size={13} aria-hidden /><span className="sr-only">{label}: </span>{children}</span>;
}

/** The card itself opens the statistics; its corner has the setup progress and the menu. */
export function ChannelCardV2({ channel, onOpen, ...actions }: { channel: TelegramChannel; onOpen: OpenChannel } & ChannelActions) {
  const text = useChannelText();
  const { say, num } = text;
  const figures = channelFigures(channel);
  const { percent } = getOverallChannelSettingsCompletion(channel, { includeBot: figures.owned });
  const notes = [
    figures.conversionUnavailable ? say("channelsV2.noConversion", { currency: currencyLabel(figures.currency) }) : figures.rateMissing ? say("channelsV2.noRate") : "",
    figures.stale ? say("channelsV2.stale") : "",
  ].filter(Boolean);
  return (
    <article className={styles.card}>
      <div className={styles.top}>
        <ChannelAvatarV2 channel={channel} />
        <div className={styles.grow}>
          <button type="button" title={channel.title} className={`${styles.name} ${styles.open}`} onClick={() => onOpen(channel, "stats")}>{channel.title}</button>
          <small className={styles.figures}>
            <span>{text.count(figures.subscribers)}</span>
            {figures.pending == null ? null : <IconFigure icon={UserPlus} label={say("channelsV2.waitingToJoin")}>{num(figures.pending)}</IconFigure>}
          </small>
        </div>
        <div className={styles.corner}>
          <ChannelSetupButton className={styles.setup} percent={percent} label={say(actions.canEdit ? "channelsV2.setup" : "channelsV2.setupOnly", { percent })}
            onClick={actions.canEdit ? () => onOpen(channel, "settings") : undefined} />
          <ChannelMenuV2 channel={channel} onOpen={onOpen} {...actions} />
        </div>
      </div>
      <small className={`${styles.figures} ${styles.activity}`}>
        <MonthChange month={figures.month} text={text} />
        {figures.viewRate == null ? null : <IconFigure icon={Eye} label={say("channelsV2.viewRate")}>{num(figures.viewRate, 1)}%</IconFigure>}
        {figures.reactionRate == null ? null : <IconFigure icon={Smile} label={say("channelsV2.reactionRate")}>{num(figures.reactionRate, 1)}%</IconFigure>}
      </small>
      <PaybackBar payback={figures.payback} currency={figures.currency} text={text} />
      {notes.map((note) => <small key={note} className={styles.warning} data-tone="low">{note}</small>)}
      <PriceGrid figures={figures} text={text} format={text.price} />
      <small className={styles.foot}>
        <span data-tone={figures.contentLow ? "low" : undefined}>{contentSay(figures, text)}</span>
        <span>{autopilotSay(figures, text)}</span>
      </small>
    </article>
  );
}

/** The same channel as one line: the brief view, and the channels of a network. */
export function ChannelRowV2({ channel, onOpen, menu }: { channel: TelegramChannel; onOpen: OpenChannel; menu?: ReactNode }) {
  const text = useChannelText();
  const { say, count, price } = text;
  const figures = channelFigures(channel);
  const { payback } = figures;
  const day = figures.prices.find((price) => price.key === "h24");
  const content = <span key="content" data-tone={figures.contentLow ? "low" : undefined}>{contentSay(figures, text)}</span>;
  return (
    <div className={styles.row}>
      <ChannelAvatarV2 channel={channel} />
      <div className={styles.grow}>
        <span className={styles.line}>
          <button type="button" title={channel.title} className={`${styles.name} ${styles.open}`} onClick={() => onOpen(channel, "stats")}>{channel.title}</button>
          <b>{count(figures.subscribers)}</b>
        </span>
        <span className={styles.facts}>
          <MonthChange month={figures.month} text={text} />
          {figures.contentLow ? content : null}
          {day?.price ? <span>{say("channelsV2.dayPrice", { price: price(day.price, figures.priceCurrency) })}</span> : null}
          {figures.contentLow ? null : content}
        </span>
        <span className={styles.line}>
          <Meter payback={payback} label={say("channelsV2.payback")} />
          <small>{paidBackSay(payback, text, true)}</small>
        </span>
      </div>
      {menu ? <div className={styles.corner}>{menu}</div> : null}
    </div>
  );
}
