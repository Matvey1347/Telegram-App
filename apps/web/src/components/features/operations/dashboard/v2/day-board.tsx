"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "@/components/navigation/link";
import { Plus } from "lucide-react";
import { createActionsFor, createHrefForSlot } from "@/components/layout/v2/create-actions";
import { CreateSheet } from "@/components/layout/v2/create-sheet";
import type { CreateSlot } from "@/hooks/use-create-request";
import { useAuth } from "@/hooks/use-auth";
import { channelLocalTime } from "@/lib/features/growth/telegram-ad-sales";
import { buildTelegramPostsUrl } from "@/lib/features/telegram/telegram-posts-url";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { WeekSlots } from "./week-slots";
import { buildBoard, type BoardMode } from "./day-board-model";
import { chosenFormat, dayLabel, formatCheck, shortFormat, type DayItem } from "./day-calendar-model";
import { initials, NameAvatar } from "./name-avatar";
import styles from "./day-board.module.css";
import type { DayCalendar } from "./use-day-calendar";

/** The owner wants every channel at once; only a very large workspace folds the rest. */
const FIRST_CHANNELS = 20;
const PROMOTION_KINDS = ["mutual-promotion", "own-channels"];
const PLACE_KINDS = ["sale", ...PROMOTION_KINDS, "post"];

const postHref = ({ channelId, managedPostId }: DayItem) =>
  managedPostId ? buildTelegramPostsUrl({ channelId, postId: managedPostId, postView: "editor" }) : null;

/** Channels × slots of one day. Starts with ad slots only; one button shows every publication. */
export function DayBoard({ calendar, onOpenSale }: { calendar: DayCalendar; onOpenSale: (saleId: string) => void }) {
  const ru = useOptionalI18n()?.locale === "ru";
  const { workspace } = useAuth();
  const { days, timezone, now, channels, postableChannels, items, slots, carriedTops } = calendar;
  const [picked, setPicked] = useState(days[0]);
  const day = days.includes(picked) ? picked : days[0];
  const [mode, setMode] = useState<BoardMode>("ads");
  const [showAll, setShowAll] = useState(false);
  const [week, setWeek] = useState(false);
  const [place, setPlace] = useState<CreateSlot | null>(null);
  const [placeOpen, setPlaceOpen] = useState(false);
  const gridRef = useRef<HTMLDivElement>(null);
  const board = useMemo(
    () => buildBoard({ mode, day, timezone, now, channelIds: channels.map(({ id }) => id), items, slots, carriedTops }),
    [mode, day, timezone, now, channels, items, slots, carriedTops],
  );
  const nowTime = channelLocalTime(now, timezone);
  const current = day === days[0] ? board.columns.findLastIndex((time) => time <= nowTime) : 0;
  // A long day opens at the present, with the hour before it still in view, not at midnight.
  useEffect(() => {
    const grid = gridRef.current;
    const column = grid?.querySelector<HTMLElement>("[data-start]");
    if (grid) grid.scrollLeft = column ? column.offsetLeft - 50 : 0;
  }, [current, day, mode]);

  const actions = createActionsFor(workspace?.access).filter(({ kind }) => PLACE_KINDS.includes(kind));
  // Posts and sales need the right to post in this very channel; their own windows leave such channels out.
  const actionsFor = (id: string) => postableChannels.some((channel) => channel.id === id)
    ? actions : actions.filter(({ kind }) => PROMOTION_KINDS.includes(kind));
  const titleOf = (id: string) => channels.find((channel) => channel.id === id)?.title ?? "";
  const dateText = (key: string, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(ru ? "ru-RU" : "en-US", { ...options, timeZone: "UTC" }).format(new Date(`${key}T12:00:00Z`));
  const dayName = (key: string) => key === days[0]
    ? (ru ? "Сегодня" : "Today")
    : `${dateText(key, { weekday: "short" }).replace(/^./, (letter) => letter.toUpperCase())} ${Number(key.slice(8))}`;
  const freeText = ru
    ? `${board.free} ${{ one: "место", few: "места", many: "мест", other: "места", zero: "мест", two: "места" }[new Intl.PluralRules("ru").select(board.free)]}`
    : `${board.free} ${board.free === 1 ? "slot" : "slots"}`;
  const broken = board.rows.some(({ cells }) => cells.some((cell) => [...cell.items, ...cell.off].some(({ ad }) => ad?.violation)));
  const hasOff = board.rows.some(({ cells }) => cells.some((cell) => cell.off.length > 0));
  const offText = ru ? "вне расписания" : "outside the schedule";
  const rows = showAll ? board.rows : board.rows.slice(0, FIRST_CHANNELS);

  const create = (slot: CreateSlot) => {
    setWeek(false);
    setPlace(slot);
    setPlaceOpen(true);
  };
  const entry = (item: DayItem, channel: string, covers?: boolean, off = false) => {
    const { ad, kind } = item;
    const check = ad && formatCheck(ad, ru);
    const time = channelLocalTime(item.at, timezone);
    const name = { AD: ru ? "Реклама" : "Ad", VP: ru ? "ВП" : "VP", CONTENT: ru ? "пост" : "post" }[kind];
    const paid = ad?.paid == null ? null : ad.paid ? (ru ? "оплачено" : "paid") : (ru ? "ждёт оплату" : "unpaid");
    const noPost = ad?.hasPost === false;
    const label = [channel, time, off && offText, [name, item.title].filter(Boolean).join(" "), ad && chosenFormat(ad, ru), check?.text, paid, covers && (ru ? "перекрывает топ рекламы" : "covers ad"), noPost && (ru ? "поста ещё нет" : "no post yet")].filter(Boolean).join(", ");
    const tone = kind === "VP" ? "vp" : kind === "CONTENT" ? "post" : ad?.paid == null ? "plain" : ad.paid ? "paid" : "waiting";
    const props = { className: styles.entry, "data-tone": tone, "data-bad": covers || check?.state === "bad", "data-no-post": noPost, "data-off": off || undefined, "aria-label": label, title: label };
    const content = <>
      {(off || (mode === "all" && covers === undefined)) && <small>{time}</small>}
      <b>{kind === "AD" && covers !== undefined ? (ru ? "Рекл." : "Ad") : kind === "AD" && item.title ? initials(item.title) : name}</b>
      {ad && shortFormat(ad, ru).map((text, index) => text && <small key={index} data-check={index ? check!.state : undefined}>{text}</small>)}
    </>;
    const href = postHref(item);
    if (ad?.paid != null) return <button key={item.id} type="button" {...props} onClick={() => { setWeek(false); onOpenSale(ad.adSaleId); }}>{content}</button>;
    if (href && !ad) return <Link key={item.id} href={href} prefetch={false} {...props}>{content}</Link>;
    return <span key={item.id} role="img" {...props}>{content}</span>;
  };

  return (
    <section aria-label={ru ? "Доска дня" : "Day board"} className={styles.board}>
      <div className={styles.head}>
        <h2>{board.free ? `${ru ? "Свободно" : "Free:"} ${freeText}` : ru ? "Свободных мест нет" : "No free slots"}</h2>
        <button type="button" className={styles.link} onClick={() => setMode(mode === "ads" ? "all" : "ads")}
          title={mode === "ads" ? (ru ? "Показать все публикации дня" : "Show every publication of the day") : (ru ? "Показать только места под рекламу" : "Show ad slots only")}>
          {mode === "ads" ? (ru ? "Все слоты" : "All slots") : (ru ? "Реклама" : "Ads")}
        </button>
        <button type="button" className={styles.link} disabled={!channels.length} onClick={() => setWeek(true)}>{ru ? "Вся неделя" : "Full week"}</button>
      </div>
      <div className={styles.days}>
        {days.map((key) => <button key={key} type="button" aria-pressed={key === day} onClick={() => setPicked(key)}>{dayName(key)}</button>)}
      </div>
      {!board.columns.length && <p className={styles.empty}>{ru ? "На этот день нет слотов и публикаций." : "No slots or publications on this day."}</p>}
      {board.columns.length > 0 && (
        <div ref={gridRef} className={styles.grid} data-mode={mode} style={{ "--n": board.columns.length } as React.CSSProperties}>
          <span className={styles.corner} />
          {board.columns.map((time, index) => <span key={time} className={styles.time} data-start={index === Math.max(0, current - 1) || undefined}>{time || offText}</span>)}
          {rows.map(({ channelId, cells }) => {
            const channel = channels.find(({ id }) => id === channelId)!;
            return [
              <Link key={channelId} href={`/telegram/channels/${channelId}`} prefetch={false} className={styles.who} aria-label={channel.title} title={channel.title}>
                <NameAvatar name={channel.title} photoUrl={channel.photoUrl} />
              </Link>,
              ...cells.map((cell, index) => (
                <div key={`${channelId} ${board.columns[index]}`} className={styles.cell}>
                  {cell.items.map((item) => entry(item, channel.title))}
                  {cell.free.map(({ at, underTop }) => {
                    const time = channelLocalTime(at, timezone);
                    const label = `${channel.title}, ${time}: ${underTop ? (ru ? "рядом чужой топ" : "another ad is on top") : (ru ? "свободно" : "free")}`;
                    return (
                      <button key={at} type="button" className={styles.entry} data-tone={underTop ? "top" : "free"} aria-label={label} title={label}
                        disabled={!actionsFor(channelId).length} onClick={() => create({ channelId, at })}>
                        {mode === "all" && <small>{time}</small>}
                        {underTop ? (ru ? "топ" : "top") : <Plus size={16} aria-hidden />}
                      </button>
                    );
                  })}
                  {!cell.items.length && !cell.free.length && (cell.taken
                    ? <span className={styles.entry} data-tone="plain">{ru ? "занято" : "taken"}</span>
                    : cell.past && !cell.off.length && <span aria-hidden className={styles.past} />)}
                  {cell.off.map((item) => entry(item, channel.title, undefined, true))}
                </div>
              )),
            ];
          })}
        </div>
      )}
      {channels.length > FIRST_CHANNELS && (
        <button type="button" className={styles.link} aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
          {showAll ? (ru ? "Свернуть" : "Show fewer") : `${ru ? "Показать все каналы" : "Show all channels"}: ${channels.length}`}
        </button>
      )}
      <p className={styles.legend}>
        <span><i data-tone="paid" />{ru ? "оплачено" : "paid"}</span>
        <span><i data-tone="waiting" />{ru ? "ждёт оплату" : "unpaid"}</span>
        <span><i data-tone="vp" />{ru ? "ВП" : "VP"}</span>
        {mode === "all" && <span><i data-tone="post" />{ru ? "пост" : "post"}</span>}
        <span><i data-no-post="true" />{ru ? "поста ещё нет" : "no post yet"}</span>
        {hasOff && <span><i data-off="true" />{offText}</span>}
        {broken && <span><i data-bad="true" />{ru ? "формат нарушен" : "format broken"}</span>}
      </p>
      {week && channels.length > 0 && createPortal(
        <WeekSlots calendar={calendar} day={day} canCreate={(id) => !!actionsFor(id).length}
          entry={entry} onCreate={create} onClose={() => setWeek(false)} />, document.body,
      )}
      {createPortal(
        <CreateSheet
          id="v2-create-place" open={placeOpen} onClose={() => setPlaceOpen(false)}
          title={place ? `${dayLabel(place.at, days, timezone, ru)}, ${channelLocalTime(place.at, timezone)}` : ""}
          caption={place ? (ru ? `Канал «${titleOf(place.channelId)}»` : titleOf(place.channelId)) : undefined}
          actions={place ? actionsFor(place.channelId).map((action) => ({ ...action, href: createHrefForSlot(action, place) })) : []}
        />,
        document.body,
      )}
    </section>
  );
}
