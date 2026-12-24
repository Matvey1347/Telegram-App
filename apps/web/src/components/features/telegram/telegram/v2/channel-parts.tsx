"use client";

import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { nameHue } from "@/components/features/operations/dashboard/v2/name-avatar";
import { TelegramEntityAvatar } from "../telegram-entity-avatar";
import { type ChannelFigures, type Payback, PRICE_SAMPLE } from "./channel-figures";
import styles from "./channels-v2.module.css";
import type { ChannelText } from "./use-channel-text";

/** The real photo, or letters on the colour of the name until there is one. The name is always written next to it. */
export function ChannelAvatarV2({ channel, large }: { channel: { title: string; photoUrl?: string | null }; large?: boolean }) {
  const letters = channel.title.match(/[\p{L}\p{N}]+/gu)?.slice(0, 2).map((word) => word[0].toUpperCase()).join("");
  return (
    <span aria-hidden className={styles.avatar} data-large={large} style={{ "--h": nameHue(channel.title) } as CSSProperties}>
      <TelegramEntityAvatar imageUrl={channel.photoUrl} kind="channel" alt="" size="md" fallback={<span className={styles.letters}>{letters}</span>} />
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

/** The short form of the payback for one-line rows; `done` is said of one channel that has paid back. */
export const paidBackSay = (payback: Payback, { t, num }: ChannelText, done = false) =>
  payback.state === "percent" ? t(done && payback.percent >= 100 ? `окупился, ${num(payback.percent)}%` : `окупилось ${num(payback.percent)}%`, `${num(payback.percent)}% paid back`)
    : payback.state === "none" ? t("вложений не было", "nothing invested") : t("нет данных", "no data");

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
  if (!contentUntil) return t("постов нет", "no content");
  const over = Date.parse(contentUntil) < Date.now();
  return `${over ? t("посты кончились", "content ran out") : t("посты до", "content until")} ${day(contentUntil)}`;
}

/** Short on a card; `full` words where there is room. */
export const autopilotSay = ({ autopilot, botMissing }: ChannelFigures, { t }: ChannelText, full = false) =>
  botMissing ? t("бот не подключён", "bot not connected")
    : autopilot === "ON" ? t(full ? "автопилот включён" : "автопилот вкл", "autopilot on")
    : autopilot === "REVIEW" ? t("автопилот на проверке", "autopilot in review")
    : autopilot === "OFF" ? t(full ? "автопилот выключен" : "автопилот выкл", "autopilot off") : "";

export type Tone = "good" | "bad" | "low" | undefined;
export const toneOf = (value: number | null | undefined): Tone => (!value ? undefined : value > 0 ? "good" : "bad");

/** One "name: value" line of a block; an unknown value is said in words. */
export function Fact({ label, tone, children }: { label: string; tone?: Tone; children: ReactNode }) {
  return <div className={styles.kv}><span>{label}</span><span data-tone={tone}>{children}</span></div>;
}

export function Block({ title, children }: { title: string; children: ReactNode }) {
  return <section><h3 className={styles.heading}>{title}</h3><div className={styles.block}>{children}</div></section>;
}

/** A line that opens another window (`onClick`) or page (`href`). */
export function ActionRow({ title, caption, danger, href, onClick }: { title: string; caption?: ReactNode; danger?: boolean; href?: string; onClick?: () => void }) {
  const content = <>
    <span className={styles.grow}>
      <span className={styles.name} data-tone={danger ? "bad" : undefined}>{title}</span>
      {caption ? <small className={styles.caption}>{caption}</small> : null}
    </span>
    {danger ? null : <ChevronRight size={18} aria-hidden />}
  </>;
  return href
    ? <Link href={href} className={styles.row}>{content}</Link>
    : <button type="button" onClick={onClick} className={styles.row}>{content}</button>;
}
