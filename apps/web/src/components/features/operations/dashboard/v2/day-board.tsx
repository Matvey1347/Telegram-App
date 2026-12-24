"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { Plus } from "lucide-react";
import { createActionsFor, createHrefForSlot } from "@/components/layout/v2/create-actions";
import { CreateSheet } from "@/components/layout/v2/create-sheet";
import type { CreateSlot } from "@/hooks/use-create-request";
import { useAuth } from "@/hooks/use-auth";
import { channelLocalTime } from "@/lib/features/growth/telegram-ad-sales";
import { Tooltip } from "@/components/ui/tooltip";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { BoardEntry } from "./board-entry";
import { WeekSlots } from "./week-slots";
import { buildBoard, type BoardMode } from "./day-board-model";
import { dayLabel, type DayItem } from "./day-calendar-model";
import { NameAvatar } from "./name-avatar";
import styles from "./day-board.module.css";
import type { DayCalendar } from "./use-day-calendar";

const PROMOTION_KINDS = ["mutual-promotion", "own-channels"];
const PLACE_KINDS = ["sale", ...PROMOTION_KINDS, "post"];

/** Channels × slots of one day. Starts with ad slots only; one button shows every publication. */
export function DayBoard({ calendar, onOpenSale }: { calendar: DayCalendar; onOpenSale: (saleId: string) => void }) {
  const ru = useOptionalI18n()?.locale === "ru";
  const { workspace } = useAuth();
  const { days, timezone, now, channels, postableChannels, items, slots, carriedTops } = calendar;
  const [picked, setPicked] = useState(days[0]);
  const day = days.includes(picked) ? picked : days[0];
  const [mode, setMode] = useState<BoardMode>("ads");
  const [week, setWeek] = useState(false);
  const [place, setPlace] = useState<CreateSlot | null>(null);
  const [placeOpen, setPlaceOpen] = useState(false);
  const gridRef = useRef<HTMLDivElement>(null);
  const board = useMemo(
    () => buildBoard({ mode, day, timezone, now, channelIds: channels.map(({ id }) => id), items, slots, carriedTops }),
    [mode, day, timezone, now, channels, items, slots, carriedTops],
  );
  const nowTime = channelLocalTime(now, timezone);
  const current = day === days[0] ? board.labels.findLastIndex((time) => time <= nowTime) : 0;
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
  const broken = board.rows.some(({ cells }) => cells.some((cell) => cell.items.some(({ ad }) => ad?.violation)));

  const create = (slot: CreateSlot) => {
    setWeek(false);
    setPlace(slot);
    setPlaceOpen(true);
  };
  // Ordered by time: the first publication after the ad, while the ad should still be on top.
  const nextOf = ({ id, channelId, at, ad }: DayItem) => {
    const until = Date.parse(at) + (ad?.topMinutes ?? 0) * 60_000;
    return items.find((row) => row.channelId === channelId && row.id !== id && row.at > at && Date.parse(row.at) < until);
  };
  const entry = (row: DayItem[], covers?: boolean, column?: string) => (
    <BoardEntry key={row[0].id} items={row} titles={row.map(({ channelId }) => titleOf(channelId))} timezone={timezone} ru={ru}
      showTime={mode === "all" && covers === undefined && (row[0].kind === "CONTENT" || channelLocalTime(row[0].at, timezone) !== column)} nextOf={nextOf} covers={covers}
      onOpenSale={(saleId) => { setWeek(false); onOpenSale(saleId); }} />
  );

  return (
    <section aria-label={ru ? "Доска дня" : "Day board"} className={styles.board}>
      <div className={styles.head}>
        <h2>{board.free ? `${ru ? "Свободно" : "Free:"} ${freeText}` : ru ? "Свободных мест нет" : "No free slots"}</h2>
        <button type="button" className={styles.link} onClick={() => setMode(mode === "ads" ? "all" : "ads")}>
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
          {board.columns.map((column, index) => <span key={column} className={styles.time} data-start={index === Math.max(0, current - 1) || undefined}>{board.labels[index]}</span>)}
          {board.rows.map(({ channelId, cells }, row) => {
            const channel = channels.find(({ id }) => id === channelId)!;
            return [
              <span key={channelId} className={styles.who} style={{ gridRow: row + 2 }}>
                <Tooltip content={channel.title}>
                  <Link href={`/telegram/channels/${channelId}`} prefetch={false} aria-label={channel.title}>
                    <NameAvatar name={channel.title} photoUrl={channel.photoUrl} />
                  </Link>
                </Tooltip>
              </span>,
              ...cells.map((cell, index) => !cell.merged && (
                <div key={`${channelId} ${board.columns[index]}`} className={styles.cell}
                  style={{ gridColumn: index + 2, gridRow: `${row + 2} / span ${cell.block?.length ?? 1}` }}>
                  {cell.block ? entry(cell.block, undefined, board.labels[index]) : <>
                    {cell.items.map((item) => entry([item], undefined, board.labels[index]))}
                    {cell.free.map(({ at, underTop }) => {
                      const time = channelLocalTime(at, timezone);
                      const state = underTop ? (ru ? "рядом чужой топ" : "another ad is on top") : (ru ? "свободно" : "free");
                      return (
                        <Tooltip key={at} className={styles.tipHost} content={`${channel.title}, ${time}: ${state}`}>
                          <button type="button" className={styles.entry} data-tone={underTop ? "top" : "free"} aria-label={`${channel.title}, ${time}: ${state}`}
                            disabled={!actionsFor(channelId).length} onClick={() => create({ channelId, at })}>
                            {mode === "all" && <small>{time}</small>}
                            {underTop ? (ru ? "топ" : "top") : <Plus size={16} aria-hidden />}
                          </button>
                        </Tooltip>
                      );
                    })}
                    {cell.past.map((at) => {
                      const time = channelLocalTime(at, timezone);
                      const text = `${channel.title}, ${time}: ${ru ? "время прошло" : "the time has passed"}`;
                      return (
                        <Tooltip key={at} className={styles.tipHost} content={text}>
                          <span role="img" className={styles.entry} data-tone="past" aria-label={text}>{mode === "all" && <small>{time}</small>}</span>
                        </Tooltip>
                      );
                    })}
                    {!cell.items.length && !cell.free.length && cell.taken
                      && <span className={styles.entry} data-tone="plain">{ru ? "занято" : "taken"}</span>}
                  </>}
                </div>
              )),
            ];
          })}
        </div>
      )}
      <p className={styles.legend}>
        <span><i data-tone="paid" />{ru ? "оплачено" : "paid"}</span>
        <span><i data-tone="waiting" />{ru ? "ждёт оплату" : "unpaid"}</span>
        <span><i data-tone="vp" />{ru ? "ВП" : "VP"}</span>
        {mode === "all" && <span><i data-tone="post" />{ru ? "пост" : "post"}</span>}
        {broken && <span><i data-bad="true" />{ru ? "формат нарушен" : "format broken"}</span>}
      </p>
      {week && channels.length > 0 && createPortal(
        <WeekSlots calendar={calendar} day={day} canCreate={(id) => !!actionsFor(id).length}
          entry={(item, covers) => entry([item], covers)} onCreate={create} onClose={() => setWeek(false)} />, document.body,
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
