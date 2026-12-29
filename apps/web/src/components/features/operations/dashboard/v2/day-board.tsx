"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Link from "@/components/navigation/link";
import { Plus } from "lucide-react";
import { createActionsFor, createHrefForSlot } from "@/components/layout/v2/create-actions";
import { CreateSheet } from "@/components/layout/v2/create-sheet";
import type { ExactSlot } from "@/hooks/use-create-request";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";
import { useAuth } from "@/hooks/use-auth";
import { channelLocalDateKey, channelLocalTime } from "@/lib/features/growth/telegram-ad-sales";
import { Button, Modal } from "@/components/ui/v2/primitives";
import { DateInput, ErrorState, Skeleton } from "@/components/ui/primitives";
import { Tooltip } from "@/components/ui/tooltip";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { BoardEntry } from "./board-entry";
import { PostWindow } from "./post-window";
import { PlacePostWindow } from "./place-post-window";
import { WeekSlots } from "./week-slots";
import { boardPostMinute, buildBoard, groupBoardPosts, isBoardConflictPost, type BoardMode } from "./day-board-model";
import { boardDays, boardStripDays, dayLabel, type DayItem } from "./day-calendar-model";
import { exactNetwork } from "@/lib/features/telegram/exact-network";
import { NameAvatar } from "./name-avatar";
import styles from "./day-board.module.css";
import type { DayCalendar } from "./use-day-calendar";
import { useWakeAt } from "./use-wake-at";
import { channelName } from "@/lib/channel-name";

const PROMOTION_KINDS = ["mutual-promotion", "own-channels"];
const PLACE_KINDS = ["sale", ...PROMOTION_KINDS, "post"];

/** Channels × slots of one day. Starts with every publication; ads alone only when the owner asks. */
export function DayBoard({ calendar, onOpenSale, dayAction, onNavigate, showPastDays }: {
  calendar: DayCalendar;
  onOpenSale?: (saleId: string) => void;
  onNavigate?: (day: string) => void;
  showPastDays?: boolean;
  /** Inside another window the board only shows the days: nothing opens or is created, and this acts on the day in view. */
  dayAction?: (day: string, name: string) => ReactNode;
}) {
  const ru = useOptionalI18n()?.locale === "ru";
  const { workspace } = useAuth();
  const { networks = [], days, timezone, now, refreshNow, channels, postableChannels, items, slots, carriedTops } = calendar;
  const today = channelLocalDateKey(now, timezone);
  const overviewDays = useMemo(() => {
    const aroundToday = boardStripDays(timezone, now);
    const start = days[0];
    return aroundToday.includes(start) ? aroundToday : boardStripDays("UTC", new Date(`${start}T12:00:00Z`), start);
  }, [days, today, timezone]);
  const stripDays = showPastDays ? overviewDays : days;
  const [picked, setPicked] = useState<string | null>(null);
  const observedToday = useRef(today);
  useEffect(() => {
    if (observedToday.current === today) return;
    observedToday.current = today;
    setPicked(null);
  }, [today]);
  const day = picked && days.includes(picked) ? picked : days[0];
  const [mode, setMode] = useState<BoardMode>("all");
  const [week, setWeek] = useState(false);
  const [place, setPlace] = useState<ExactSlot | null>(null);
  const [placeOpen, setPlaceOpen] = useState(false);
  const [missed, setMissed] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ channelId: string; minute: number } | null>(null);
  const [conflictPostId, setConflictPostId] = useState<string | null>(null);
  const [openPost, setOpenPost] = useState<DayItem | null>(null);
  const [placing, setPlacing] = useState<ExactSlot | null>(null);
  const expired = placeOpen && place && Date.parse(place.at) <= now.getTime() ? place.at : missed;
  const gridRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const board = useMemo(
    () => buildBoard({ mode, day, timezone, now, channelIds: channels.map(({ id }) => id), items, slots, carriedTops }),
    [mode, day, timezone, now, channels, items, slots, carriedTops],
  );
  const nextConflictChange = useMemo(() => {
    let next = Infinity;
    for (const { cells } of board.rows) {
      for (const cell of cells) {
        for (const posts of groupBoardPosts(cell.rest, now)) {
          if (posts.length < 2) continue;
          for (const post of posts) next = Math.min(next, Date.parse(post.scheduledAt ?? post.at));
        }
      }
    }
    return next;
  }, [board, now]);
  useWakeAt(placeOpen && place ? Date.parse(place.at) : null, refreshNow);
  useWakeAt(Number.isFinite(nextConflictChange) ? nextConflictChange : null, refreshNow);
  const nowTime = channelLocalTime(now, timezone);
  const historical = day < today;
  const current = day === today ? board.labels.findLastIndex((time) => time <= nowTime) : 0;
  // A long day opens at the present, with the hour before it still in view, not at midnight.
  useEffect(() => {
    const grid = gridRef.current;
    const column = grid?.querySelector<HTMLElement>("[data-start]");
    if (grid) grid.scrollLeft = column ? column.offsetLeft - 50 : 0;
  }, [current, day, mode, calendar.loading, calendar.failed]);
  useEffect(() => {
    const strip = stripRef.current;
    const selected = strip?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (strip && selected) strip.scrollLeft = Math.max(0, selected.offsetLeft - selected.offsetWidth * 2 - 12);
  }, [day, stripDays, calendar.loading, calendar.failed]);

  const actions = dayAction ? [] : createActionsFor(workspace?.access).filter(({ kind }) => PLACE_KINDS.includes(kind));
  // Posts and sales need the right to post in this very channel; their own windows leave such channels out.
  const actionsFor = (id: string) => postableChannels.some((channel) => channel.id === id)
    ? actions : actions.filter(({ kind }) => PROMOTION_KINDS.includes(kind));
  const titleOf = (id: string) => channelName(channels.find((channel) => channel.id === id)?.title);
  const dateText = (key: string, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(ru ? "ru-RU" : "en-US", { ...options, timeZone: "UTC" }).format(new Date(`${key}T12:00:00Z`));
  const dayName = (key: string) => key === today
    ? (ru ? "Сегодня" : "Today")
    : `${dateText(key, { weekday: "short" }).replace(/^./, (letter) => letter.toUpperCase())} ${Number(key.slice(8))}`;
  const navigate = (key: string) => { setPicked(key === today ? null : key); onNavigate?.(key); };
  const previous = new Date(`${day}T12:00:00Z`);
  previous.setUTCDate(previous.getUTCDate() - 1);
  const freeText = ru
    ? `${board.free} ${{ one: "место", few: "места", many: "мест", other: "места", zero: "мест", two: "места" }[new Intl.PluralRules("ru").select(board.free)]}`
    : `${board.free} ${board.free === 1 ? "slot" : "slots"}`;
  const broken = board.rows.some(({ cells }) => cells.some((cell) => cell.items.some(({ ad }) => ad?.violation)));

  const create = (slot: ExactSlot) => {
    setWeek(false);
    // The screen can be older than the slot, so every press checks the clock.
    const late = new Date(slot.at) <= new Date();
    setMissed(late ? slot.at : null);
    setPlaceOpen(!late);
    if (late) return refreshNow();
    setPlace(slot);
  };
  /** Tracks before each column; a column with something beside a block takes more than one. */
  const tracks = board.lanes.reduce((starts, lanes) => [...starts, starts.at(-1)! + lanes], [0]);
  const across = (index: number, { lane, span }: { lane: number; span: number }) =>
    `${tracks[index] + lane + 2}${span > 1 ? ` / span ${span}` : ""}`;
  const entry = (row: DayItem[], covers?: boolean, column?: string) => (
    <BoardEntry key={row[0].id} items={row} titles={row.map(({ channelId }) => titleOf(channelId))}
      network={exactNetwork(row.map(({ channelId }) => channelId), channels.map(({ id }) => id), networks)} timezone={timezone} ru={ru}
      showTime={mode === "all" && covers === undefined && (row[0].kind === "CONTENT" || !column?.startsWith(channelLocalTime(row[0].at, timezone)))} covers={covers}
      onOpenSale={channelLocalDateKey(row[0].at, timezone) >= today && onOpenSale ? (saleId) => { setWeek(false); onOpenSale(saleId); } : undefined}
      onOpenPost={dayAction || channelLocalDateKey(row[0].at, timezone) < today ? undefined : (item) => { setWeek(false); setConflictPostId(null); setOpenPost(item); }} />
  );

  const conflictingPosts = conflict ? items.filter((item) =>
    item.channelId === conflict.channelId && boardPostMinute(item) === conflict.minute && isBoardConflictPost(item, now)) : [];
  if (conflict && conflictingPosts.length < 2) setConflict(null);
  const selectedPost = conflictPostId ? items.find((item) => item.id === conflictPostId) : openPost;
  if (conflictPostId && !selectedPost) setConflictPostId(null);
  const closePost = () => { setOpenPost(null); setConflictPostId(null); };
  const conflictLabel = (posts: DayItem[]) => {
    const time = channelLocalTime(posts[0].at, timezone);
    return ru ? `${time}: постов в одном слоте — ${posts.length}` : `${time}: ${posts.length} posts in one slot`;
  };

  return (
    <section aria-label={ru ? "Доска дня" : "Day board"} className={styles.board}>
      <div className={styles.head}>
        <h2>{calendar.checking ? (ru ? "Проверяем доступность…" : "Checking availability…") : calendar.loading || calendar.failed || calendar.needsRetry ? (ru ? "Доска дня" : "Day board") : board.free ? `${ru ? "Свободно" : "Free:"} ${freeText}` : ru ? "Свободных мест нет" : "No free slots"}</h2>
        <button type="button" className={styles.link} disabled={calendar.loading || calendar.failed} onClick={() => setMode(mode === "ads" ? "all" : "ads")}>
          {mode === "ads" ? (ru ? "Все слоты" : "All slots") : (ru ? "Реклама" : "Ads")}
        </button>
        {!dayAction && <button type="button" className={styles.link} disabled={!channels.length || calendar.loading || calendar.failed} onClick={() => setWeek(true)}>{ru ? "Вся неделя" : "Full week"}</button>}
      </div>
      {onNavigate && <div className={styles.navigation}>
          <button type="button" aria-label={ru ? "Предыдущий день" : "Previous day"} onClick={() => navigate(previous.toISOString().slice(0, 10))}>‹</button>
          <DateInput key={day} required aria-label={ru ? "День" : "Day"} triggerLabel={ru ? "Выбрать день" : "Choose day"} todayDate={today} value={day} onChange={(event) => { if (event.target.value) navigate(event.target.value); }} />
          <button type="button" aria-label={ru ? "Вернуться к сегодня" : "Go to today"} onClick={() => { refreshNow(); navigate(channelLocalDateKey(new Date(), timezone)); }}>{ru ? "Сегодня" : "Today"}</button>
      </div>}
      {calendar.failed ? <ErrorState text={ru ? "Не удалось загрузить календарь дня" : "Could not load the day calendar"} onRetry={calendar.retry} />
        : calendar.loading ? <Skeleton className={styles.calendarLoading} /> : <>
      {calendar.needsRetry && <button type="button" className={styles.link} onClick={calendar.retry}>{ru ? "Повторить проверку доступности" : "Retry availability check"}</button>}
      <div ref={stripRef} className={`${styles.days} ${showPastDays ? styles.daysScrollable : ""}`}>
        {stripDays.map((key) => <button key={key} type="button" aria-pressed={key === day} onClick={() => navigate(key)}>{dayName(key)}</button>)}
      </div>
      {expired && <p role="alert" className={styles.warning}>
        {ru ? `Время ${channelLocalTime(expired, timezone)} уже прошло. Выберите другое.` : `${channelLocalTime(expired, timezone)} has already passed. Pick another time.`}
      </p>}
      {!board.columns.length && <p className={styles.empty}>{ru ? "На этот день нет слотов и публикаций." : "No slots or publications on this day."}</p>}
      {board.columns.length > 0 && (
        <div ref={gridRef} className={styles.grid} data-mode={mode} style={{ "--n": tracks.at(-1) } as React.CSSProperties}>
          <span className={styles.corner} />
          {board.columns.map((column, index) => <span key={column} className={styles.time} data-start={index === Math.max(0, current - 1) || undefined} style={{ gridColumn: across(index, { lane: 0, span: board.lanes[index] }) }}>{board.labels[index]}</span>)}
          {board.rows.map(({ channelId, cells }, row) => {
            const channel = channels.find(({ id }) => id === channelId)!;
            const name = channelName(channel.title);
            const face = <NameAvatar name={channel.title} photoUrl={channel.photoUrl} channel />;
            return [
              <span key={channelId} className={styles.who} style={{ gridRow: row + 2 }}>
                <Tooltip content={name}>
                  {dayAction ? <span role="img" aria-label={name}>{face}</span>
                    : <Link href={`/telegram/channels/${channelId}`} prefetch={false} aria-label={name}>{face}</Link>}
                </Tooltip>
              </span>,
              ...cells.flatMap((cell, index) => [
                ...cell.blocks.map((block) => (
                  <div key={`${channelId} ${block.items[0].id}`} className={styles.cell}
                    style={{ gridColumn: across(index, block), gridRow: `${row + 2} / span ${block.items.length}` }}>
                    {entry(block.items, undefined, board.labels[index])}
                  </div>
                )),
                cell.place && (
                  <div key={`${channelId} ${board.columns[index]}`} className={styles.cell}
                    style={{ gridColumn: across(index, cell.place), gridRow: `${row + 2} / span 1` }}>
                    {groupBoardPosts(cell.rest, now).map((posts) => {
                      if (posts.length === 1) return entry(posts, undefined, board.labels[index]);
                      const label = `${name}, ${conflictLabel(posts)}`;
                      const content = <><small>{channelLocalTime(posts[0].at, timezone)} · {posts.length}</small>
                        <b className={styles.conflictLabel}>{ru ? "Конфликт" : "Conflict"}</b></>;
                      return dayAction || historical
                        ? <span key={posts[0].id} role="img" tabIndex={0} className={styles.entry} data-bad="true" aria-label={label}>{content}</span>
                        : <button key={posts[0].id} type="button" className={styles.entry} data-bad="true" aria-label={label}
                            onClick={() => setConflict({ channelId, minute: boardPostMinute(posts[0]) })}>{content}</button>;
                    })}
                    {!calendar.checking && !calendar.needsRetry && cell.free.map(({ at, underTop }) => {
                      const time = channelLocalTime(at, timezone);
                      const state = underTop ? (ru ? "рядом чужой топ" : "another ad is on top") : (ru ? "свободно" : "free");
                      return (
                        <Tooltip key={at} className={styles.tipHost} content={`${name}, ${time}: ${state}`}>
                          <button type="button" className={styles.entry} data-tone={underTop ? "top" : "free"} aria-label={`${name}, ${time}: ${state}`}
                            disabled={!actionsFor(channelId).length} onClick={() => create({ channelId, at })}>
                            {mode === "all" && <small>{time}</small>}
                            {underTop ? (ru ? "топ" : "top") : <Plus size={16} aria-hidden />}
                          </button>
                        </Tooltip>
                      );
                    })}
                    {cell.past.map((at) => {
                      const time = channelLocalTime(at, timezone);
                      const text = `${name}, ${time}: ${ru ? "время прошло" : "the time has passed"}`;
                      return (
                        <Tooltip key={at} className={styles.tipHost} content={text}>
                          <span role="img" className={styles.entry} data-tone="past" aria-label={text}>{mode === "all" && <small>{time}</small>}</span>
                        </Tooltip>
                      );
                    })}
                    {cell.taken && <span className={styles.entry} data-tone="plain">{ru ? "занято" : "taken"}</span>}
                  </div>
                ),
              ]),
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
      {dayAction?.(day, dayName(day))}
      {week && channels.length > 0 && createPortal(
        <WeekSlots calendar={calendar} day={day} canCreate={(id) => !!actionsFor(id).length}
          entry={(item, covers) => entry([item], covers)} onCreate={create} onClose={() => setWeek(false)} />, document.body,
      )}
      {conflictingPosts.length > 1 && createPortal(
        <Modal open onClose={() => setConflict(null)} closeLabel={ru ? "Закрыть" : "Close"} title={conflictLabel(conflictingPosts)}>
          <div className={styles.conflictPosts}>
            {conflictingPosts.map((item, index) => {
              const title = item.title || (ru ? `Пост ${index + 1}` : `Post ${index + 1}`);
              return item.managedPostId
                ? <Button key={item.id} onClick={() => { setConflict(null); setConflictPostId(item.id); }}>{title}</Button>
                : <p key={item.id}>{title}</p>;
            })}
          </div>
        </Modal>, document.body,
      )}
      {selectedPost && createPortal(
        <PostWindow key={selectedPost.id} item={selectedPost} channel={channels.find(({ id }) => id === selectedPost.channelId)} timezone={timezone} now={now} ru={ru}
          close={closePost} />, document.body,
      )}
      {placing && createPortal(
        <PlacePostWindow slot={placing} channels={channels.filter(({ id }) => postableChannels.some((channel) => channel.id === id))}
          items={items} slots={slots} days={boardDays(timezone, now)} timezone={timezone} ru={ru} close={() => setPlacing(null)} />, document.body,
      )}
      {createPortal(
        <CreateSheet
          id="v2-create-place" open={placeOpen && !expired} onClose={() => setPlaceOpen(false)} slot={place}
          title={place ? `${dayLabel(place.at, boardDays(timezone, now), timezone, ru)}, ${channelLocalTime(place.at, timezone)}` : ""}
          caption={place ? (ru ? `Канал «${titleOf(place.channelId)}»` : titleOf(place.channelId)) : undefined}
          actions={place ? actionsFor(place.channelId).map((action) => ({
            ...action, href: createHrefForSlot(action, place),
            onPick: action.kind === "post" && workspaceCan(workspace?.access, "posts.schedule")
              ? () => { setPlaceOpen(false); setPlacing(place); } : undefined,
          })) : []}
        />,
        document.body,
      )}
      </>}
    </section>
  );
}
