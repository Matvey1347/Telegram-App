"use client";

import { currencyLabel } from "@/lib/features/finance/currency-label";
import { Eye, type LucideIcon, Smile, UserPlus } from "lucide-react";
import type { ReactNode } from "react";
import type { TelegramChannel } from "@/lib/api";
import { channelName } from "@/lib/channel-name";
import { getOverallChannelSettingsCompletion } from "../channel-settings-completion";
import { ChannelSetupButton } from "../channel-setup-button";
import { channelFigures } from "./channel-figures";
import { type ChannelActions, ChannelMenuV2, type OpenChannel } from "./channel-menu-v2";
import { autopilotSay, ChannelAvatarV2, contentSay, Meter, MonthChange, paidBackSay, PriceGrid } from "./channel-parts";
import { ChannelMoneyV2 } from "./channel-money-v2";
import styles from "./channels-v2.module.css";
import { useChannelText } from "./use-channel-text";

/** A figure said by an icon; its name is read aloud. */
function IconFigure({ icon: Icon, label, children }: { icon: LucideIcon; label: string; children: ReactNode }) {
  return <span className={styles.figure}><Icon size={13} aria-hidden /><span className="sr-only">{label}: </span>{children}</span>;
}

/** The card itself opens the statistics; its corner has the setup progress and the menu. */
export function ChannelCardV2({ channel, onOpen, ...actions }: { channel: TelegramChannel; onOpen: OpenChannel } & ChannelActions) {
  const text = useChannelText();
  const { say, num, plural } = text;
  const figures = channelFigures(channel);
  const { percent } = getOverallChannelSettingsCompletion(channel, { includeBot: figures.owned });
  const note = figures.conversionUnavailable ? say("channelsV2.noConversion", { currency: currencyLabel(figures.currency) }) : figures.rateMissing ? say("channelsV2.noRate") : "";
  return (
    <article className={styles.card}>
      <div className={styles.top}>
        <ChannelAvatarV2 channel={channel} />
        <div className={styles.grow}>
          <button type="button" title={channelName(channel.title)} className={`${styles.name} ${styles.open}`} onClick={() => onOpen(channel, "stats")}>{channelName(channel.title)}</button>
          <small className={styles.figures}>
            <span>{text.count(figures.subscribers)}</span>
            {figures.pending == null ? null : (
              <span className={styles.requests}>
                <UserPlus size={13} aria-hidden />
                {num(figures.pending)} {say(plural(figures.pending, ["channelsV2.requestOne", "channelsV2.requestFew", "channelsV2.requestMany"], ["channelsV2.requestOne", "channelsV2.requestMany"]) as "channelsV2.requestOne")}
              </span>
            )}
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
      <ChannelMoneyV2 figures={figures} text={text} />
      {note ? <small className={styles.warning} data-tone="low">{note}</small> : null}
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
          <button type="button" title={channelName(channel.title)} className={`${styles.name} ${styles.open}`} onClick={() => onOpen(channel, "stats")}>{channelName(channel.title)}</button>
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
