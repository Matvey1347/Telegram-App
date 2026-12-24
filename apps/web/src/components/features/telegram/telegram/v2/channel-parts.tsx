"use client";

import { TelegramEntityAvatar } from "../telegram-entity-avatar";
import { type ChannelFigures, type Payback, PRICE_SAMPLE } from "./channel-figures";
import styles from "./channels-v2.module.css";
import type { ChannelText } from "./use-channel-text";

/** The real photo, or two letters until there is one. The name is always written next to it. */
export function ChannelAvatarV2({ channel, large }: { channel: { title: string; photoUrl?: string | null }; large?: boolean }) {
  const letters = channel.title.match(/[\p{L}\p{N}]+/gu)?.slice(0, 2).map((word) => word[0].toUpperCase()).join("");
  return (
    <span aria-hidden className={styles.avatar} data-large={large}>
      <TelegramEntityAvatar imageUrl={channel.photoUrl} kind="channel" alt="" size="md" fallback={letters} />
    </span>
  );
}

export function Meter({ payback, label }: { payback: Payback; label: string }) {
  const width = Math.min(100, Math.max(0, payback.percent));
  return (
    <span role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(width)}
      aria-valuetext={payback.state === "percent" ? `${Math.round(payback.percent)}%` : undefined} className={styles.meter}>
      <i data-low={payback.percent < 100} style={{ width: `${width}%` }} />
    </span>
  );
}

export function PaybackBar({ payback, currency, text }: { payback: Payback; currency: string; text: ChannelText }) {
  const { t, money, num, plural } = text;
  const known = payback.state === "percent";
  const label = known ? t("Окупаемость", "Payback") : t("Вложения", "Invested");
  return (
    <span className={styles.pay}>
      <span className={styles.kv}>
        <span>{label}</span>
        <b>{known ? `${num(payback.percent)}%` : payback.state === "none" ? t("не было", "nothing") : t("нет данных", "no data")}</b>
      </span>
      <Meter payback={payback} label={label} />
      {payback.earned != null ? (
        <small>
          {t("заработано", "earned")} {money(payback.earned, currency, true)}
          {payback.spent > 0 ? ` ${t("из", "of")} ${money(payback.spent, currency, true)}` : ""}
          {payback.adsLeft ? `. ${t("До окупаемости ещё", "To break even:")} ${num(payback.adsLeft)} ${plural(payback.adsLeft, ["реклама", "рекламы", "реклам"], ["ad", "ads"])}` : ""}
        </small>
      ) : null}
    </span>
  );
}

export function PriceGrid({ figures, text }: { figures: Pick<ChannelFigures, "prices" | "priceCurrency">; text: ChannelText }) {
  const { t, money, num } = text;
  if (!figures.prices.length) return null;
  return (
    <span className={styles.prices}>
      {figures.prices.map(({ key, label, price, views, posts }) => (
        <span key={key}>
          <small>{label ?? t("Навсегда", "Forever")}</small>
          <b>{price ? money(price, figures.priceCurrency) : t("нет цены", "no price")}</b>
          <small>
            {views != null
              ? `${num(views)} ${t("просм.", "views")}`
              : t(`постов ${posts} из ${PRICE_SAMPLE}`, `${posts} of ${PRICE_SAMPLE} posts`)}
          </small>
        </span>
      ))}
    </span>
  );
}

export function MonthChange({ month, text }: { month: ChannelFigures["month"]; text: ChannelText }) {
  if (!month) return null;
  const change = month.absoluteChange;
  return <span data-tone={change < 0 ? "bad" : change > 0 ? "good" : undefined}>{text.month(change)}</span>;
}

export function contentSay({ contentUntil }: ChannelFigures, { t, day }: ChannelText) {
  if (!contentUntil) return t("контента нет", "no content");
  const over = Date.parse(contentUntil) < Date.now();
  return `${over ? t("контент кончился", "content ran out") : t("контент до", "content until")} ${day(contentUntil)}`;
}

export const autopilotSay = ({ autopilot, botMissing }: ChannelFigures, { t }: ChannelText) =>
  botMissing ? t("бот не подключён", "bot not connected")
    : autopilot === "ON" ? t("автопилот вкл", "autopilot on")
    : autopilot === "REVIEW" ? t("автопилот на проверке", "autopilot in review")
    : autopilot === "OFF" ? t("автопилот выкл", "autopilot off") : "";
