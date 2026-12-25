"use client";

import type { ReactNode } from "react";
import Link from "@/components/navigation/link";
import { StatusPill } from "@/components/ui/v2/primitives";
import { channelLocalDateKey, channelLocalTime } from "@/lib/features/growth/telegram-ad-sales";
import { buildTelegramPostsUrl } from "@/lib/features/telegram/telegram-posts-url";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { chosenFormat, formatCheck, type DayItem } from "./day-calendar-model";
import { NameAvatar } from "./name-avatar";
import styles from "./today-v2.module.css";
import type { DayCalendar } from "./use-day-calendar";
import { channelName } from "@/lib/channel-name";

export const postHref = ({ channelId, managedPostId }: DayItem) =>
  managedPostId ? buildTelegramPostsUrl({ channelId, postId: managedPostId, postView: "editor" }) : null;

function itemStatus({ kind, ad }: DayItem, ru: boolean) {
  if (kind === "VP") return <StatusPill tone="vp" value={ru ? "ВП" : "VP"} />;
  if (kind === "CONTENT") return <StatusPill tone="info" value={ru ? "пост" : "post"} />;
  if (ad?.paid == null) return <StatusPill value={ru ? "реклама" : "ad"} />;
  return ad.paid
    ? <StatusPill tone="paid" value={ru ? "получено" : "paid"} />
    : <StatusPill tone="waiting" value={ru ? "не оплачено" : "unpaid"} />;
}

/** Today's publications by time. An ad shows the agreed format next to what it really gets. */
export function DaySchedule({ calendar, onOpenSale }: { calendar: DayCalendar; onOpenSale: (saleId: string) => void }) {
  const ru = useOptionalI18n()?.locale === "ru";
  const { items, channels, days, timezone } = calendar;
  const today = items.filter((item) => channelLocalDateKey(item.at, timezone) === days[0]);
  const kinds = { AD: ru ? "Реклама" : "Ad", VP: ru ? "ВП" : "VP", CONTENT: ru ? "Пост" : "Post" };
  return (
    <section aria-label={ru ? "Расписание на сегодня" : "Today's schedule"}>
      <h2 className={styles.blockTitle}>{ru ? "Расписание на сегодня" : "Today's schedule"}</h2>
      {!today.length && <p className={styles.empty}>{ru ? "Сегодня пусто." : "Nothing today."}</p>}
      {today.map((item) => {
        const channel = channels.find(({ id }) => id === item.channelId);
        const { ad } = item;
        const check = ad && formatCheck(ad, ru);
        const title = item.kind === "CONTENT" ? item.title || kinds.CONTENT : [kinds[item.kind], item.title].filter(Boolean).join(" · ");
        const content: ReactNode = <>
          <span className={styles.time}>{channelLocalTime(item.at, timezone)}</span>
          {item.kind !== "CONTENT" && item.title
            ? <NameAvatar name={item.title} />
            : <NameAvatar name={channel?.title ?? "?"} photoUrl={channel?.photoUrl} channel />}
          <span className={styles.grow}>
            <b className={styles.rowTitle}>{title}</b>
            <span className={styles.caption}>
              {[channel && channelName(channel.title), ad && chosenFormat(ad, ru)].filter(Boolean).join(" · ")}
              {check && <> · <span data-check={check.state}>{check.text}</span></>}
              {ad?.hasPost === false && <> · <span>{ru ? "поста ещё нет" : "no post yet"}</span></>}
            </span>
          </span>
          {itemStatus(item, ru)}
        </>;
        const href = postHref(item);
        // Without access to sales the server hides the deal, so there is nothing to open.
        if (ad?.paid != null) return <button key={item.id} type="button" className={styles.row} onClick={() => onOpenSale(ad.adSaleId)}>{content}</button>;
        if (href && !ad) return <Link key={item.id} href={href} prefetch={false} className={styles.row}>{content}</Link>;
        return <div key={item.id} className={styles.row}>{content}</div>;
      })}
    </section>
  );
}
