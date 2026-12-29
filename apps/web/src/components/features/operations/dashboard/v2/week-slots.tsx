"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { SlideSheet } from "@/components/layout/v2/create-sheet";
import { Select } from "@/components/ui/v2/select";
import { canonicalizeTimeInputValue, TimeInput } from "@/components/ui/time-input";
import { channelLocalDateKey, channelLocalTime, zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";
import { useAuth } from "@/hooks/use-auth";
import type { ExactSlot } from "@/hooks/use-create-request";
import { telegramPublicationSchedulesApi } from "@/lib/api";
import { channelName } from "@/lib/channel-name";
import { useDashboardCalendar } from "@/lib/features/telegram/use-dashboard-calendar";
import { telegramPublicationScheduleKeys } from "@/lib/query-keys";
import { useOptionalI18n } from "@/providers/i18n-provider";
import { buildBoard, channelTops } from "./day-board-model";
import { boardRange, calendarItems, type DayItem } from "./day-calendar-model";
import { initials } from "./name-avatar";
import type { DayCalendar } from "./use-day-calendar";
import { useFutureSlot } from "./use-future-slot";
import styles from "./day-board.module.css";

function weekDays(day: string, offset: number) {
  const date = new Date(day);
  const monday = date.getTime() + (offset * 7 - (date.getUTCDay() + 6) % 7) * 86400000;
  return Array.from({ length: 7 }, (_, i) => new Date(monday + i * 86400000).toISOString().slice(0, 10));
}

export function WeekSlots({ calendar, day, entry, canCreate, onCreate, onClose }: {
  calendar: DayCalendar; day: string;
  entry: (item: DayItem, covers: boolean) => ReactNode;
  canCreate: (id: string) => boolean; onCreate: (slot: ExactSlot) => void; onClose: () => void;
}) {
  const ru = useOptionalI18n()?.locale === "ru";
  const { workspace, user } = useAuth();
  const { channels, timezone } = calendar;
  const { now, create, warning: missed } = useFutureSlot({ calendarNow: calendar.now, timezone, ru, onCreate });
  const [selected, setSelected] = useState(channels[0].id);
  const { id, title } = channels.find((channel) => channel.id === selected) ?? channels[0];
  const [offset, setOffset] = useState(0);
  const days = useMemo(() => weekDays(day, offset), [day, offset]);
  const range = useMemo(() => boardRange(days, timezone), [days, timezone]);
  const dashboard = useDashboardCalendar(workspace?.id ?? "", [id], range, user?.id);
  // Dashboard slots are ads only. Regular post times come from the channel schedule.
  const schedule = useQuery({
    queryKey: [...telegramPublicationScheduleKeys.occurrences(id, range), workspace?.id ?? "", user?.id ?? ""],
    queryFn: () => telegramPublicationSchedulesApi.occurrences(id, range, workspace?.id),
    placeholderData: () => undefined,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
  });
  const grid = useMemo(() => {
    const data = dashboard.data;
    if (!data || !schedule.data) return null;
    const items = calendarItems(data);
    const tops = channelTops(id, items, data.carriedTops);
    const content = schedule.data.filter((slot) => slot.kind === "CONTENT");
    const regular = new Set(content.map(({ scheduledAt }) =>
      channelLocalDateKey(scheduledAt, timezone) + channelLocalTime(scheduledAt, timezone)));
    const slots = { [id]: [...(data.adSlotsByChannel[id] ?? []), ...content] };
    const columns = days.map((key) => {
      const board = buildBoard({ mode: "week", day: key, timezone, now, channelIds: [id], items,
        slots,
        carriedTops: data.carriedTops });
      return new Map(board.columns.map((time, i) => [time, board.rows[0].cells[i]]));
    });
    const times = [...new Set(columns.flatMap((column) => [...column.keys()]))].sort();
    return { columns, times, regular, tops };
  }, [dashboard.data, schedule.data, id, days, timezone, now]);
  const date = (key: string, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(ru ? "ru-RU" : "en-US", { ...options, timeZone: "UTC" }).format(new Date(key));
  const short = { month: "short", day: "numeric" } as const;
  const failed = dashboard.isError || schedule.isError;
  const checking = failed || dashboard.isFetching || dashboard.isPaused || schedule.isFetching || schedule.isPaused;
  const enabled = canCreate(id);
  const busy = (key: string, time: string) => {
    const cell = grid?.columns[days.indexOf(key)]?.get(time);
    return Boolean(cell && (cell.items.length || cell.taken));
  };

  return <SlideSheet id="v2-week" open heading={ru ? "Календарь слотов" : "Slot calendar"} onClose={onClose}>
    <div className={styles.board}>
      <Select className={styles.weekSelect} aria-label={ru ? "Канал" : "Channel"} value={id} onChange={(event) => setSelected(event.target.value)}>
        {channels.map((channel) => <option key={channel.id} value={channel.id}
          data-icon-url={channel.photoUrl ?? undefined} data-icon-fallback={initials(channel.title)}>{channelName(channel.title)}</option>)}
      </Select>
      <div className={styles.weekNav}>
        <button type="button" aria-label={ru ? "Предыдущая неделя" : "Previous week"} onClick={() => setOffset(offset - 1)}><ChevronLeft size={20} /></button>
        <b aria-live="polite">{date(days[0], short)} – {date(days[6], short)}</b>
        <button type="button" aria-label={ru ? "Следующая неделя" : "Next week"} onClick={() => setOffset(offset + 1)}><ChevronRight size={20} /></button>
      </div>
      {grid && checking && !failed && <p role="status">{ru ? "Проверяем доступность…" : "Checking availability…"}</p>}
      {failed ? <button type="button" className={styles.link} onClick={() => {
        if (dashboard.isError) void dashboard.refetch();
        if (schedule.isError) void schedule.refetch();
      }}>{ru ? "Не удалось загрузить. Повторить" : "Load failed. Retry"}</button>
      : null}
      {!grid ? (!failed && <p role="status">{ru ? "Загрузка…" : "Loading…"}</p>)
      : !grid.times.length ? <p className={styles.empty}>{ru ? "Нет слотов и публикаций" : "No slots or publications"}</p>
      : <table className={styles.week}>
        <thead><tr><th />{days.map((key) => <th scope="col" key={key} aria-current={key === channelLocalDateKey(now, timezone) ? "date" : undefined}>
          {date(key, { weekday: "short" }).replace(/^./, (c) => c.toUpperCase())}<br />{Number(key.slice(8))}
        </th>)}</tr></thead>
        <tbody>{grid.times.map((time) => <tr key={time}><th scope="row">{time}</th>
          {grid.columns.map((column, i) => {
            const cell = column.get(time);
            const postTime = grid.regular.has(days[i] + time);
            return <td key={days[i]}>
              {cell?.items.map((item) => {
                const at = Date.parse(item.at);
                const canCover = item.ad ? item.ad.reason !== "UNPUBLISHED"
                  : item.status === "PUBLISHED" || at > now.getTime();
                return entry(item, canCover && grid.tops.some((top) => at > top.from && at < top.to));
              })}
              {!checking && cell?.free.map(({ at, underTop, slotId, kind }) => {
                const regular = kind === "CONTENT";
                const status = regular ? (ru ? "время поста" : "post time") : (ru ? "свободно" : "free");
                const warning = underTop ? (ru ? ", рядом чужой топ" : ", another ad is on top") : "";
                const label = `${channelName(title)}, ${date(days[i], short)}, ${time}: ${status}${warning}`;
                return <button key={`${slotId} ${at}`} type="button" className={styles.entry} disabled={!enabled}
                  data-tone={underTop ? "top" : regular ? "plain" : "free"}
                  aria-label={label} title={label} onClick={() => create({ channelId: id, at })}>
                  {regular ? (ru ? "пост" : "post") : <Plus size={15} />}
                  {underTop && <small>{ru ? "топ" : "top"}</small>}
                </button>;
              })}
              {cell && !cell.items.length && !cell.free.length && (cell.taken || postTime)
                && <span className={styles.past}>{cell.taken ? "•" : ru ? "пост" : "post"}</span>}
            </td>;
          })}
        </tr>)}</tbody>
      </table>}
      <p className={styles.legend}>
        <span><i data-tone="paid" />{ru ? "Реклама" : "Ad"}</span>
        <span><i data-tone="waiting" />{ru ? "Ждёт оплату" : "Unpaid"}</span>
        <span><i data-tone="vp" />{ru ? "ВП" : "VP"}</span>
        <span><i data-tone="post" />{ru ? "Свой пост" : "Own post"}</span>
        <span><i data-tone="plain" />{ru ? "Время поста" : "Post time"}</span>
        <span><i data-bad="true" />{ru ? "Нарушение формата или перекрытие топа" : "Broken format or ad covered"}</span>
      </p>
      {enabled && !checking && days[6] >= channelLocalDateKey(now, timezone) && <CustomTime key={days[0]} days={days} initial={days.includes(day) ? day : days[0]}
        timezone={timezone} now={now} ru={ru} ready={Boolean(grid) || failed} busy={busy} onPick={(at) => create({ channelId: id, at })} />}
      {missed && <p role="alert" className={styles.warning}>{missed}</p>}
    </div>
  </SlideSheet>;
}

function CustomTime({ days, initial, timezone, now, ru, ready, busy, onPick }: {
  days: string[]; initial: string; timezone: string; now: Date; ru: boolean;
  /** The week is read, so `busy` knows what stands at a time. */
  ready: boolean; busy: (day: string, time: string) => boolean; onPick: (at: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(initial);
  const [input, setInput] = useState("");
  const time = canonicalizeTimeInputValue(input);
  const at = time && zonedDateTimeToUtc(date, time, timezone);
  const valid = ready && at && at > now && channelLocalTime(at, timezone) === time && channelLocalDateKey(at, timezone) === date;
  return <>
    <button type="button" className={styles.link} aria-expanded={open} onClick={() => setOpen(!open)}>
      <Plus size={16} />{ru ? "Своё время (вне слота)" : "Custom time (outside a slot)"}
    </button>
    {open && <div className={styles.custom}>
      <Select aria-label={ru ? "Дата" : "Date"} value={date} onChange={(event) => setDate(event.target.value)}>
        {days.map((key) => <option key={key} value={key} disabled={key < channelLocalDateKey(now, timezone)}>{key}</option>)}
      </Select>
      <TimeInput aria-label={ru ? "Время" : "Time"} value={input} onChange={(event) => setInput(event.target.value)} />
      <button type="button" className={styles.link} disabled={!valid} onClick={() => valid && onPick(at.toISOString())}>
        {ru ? "Далее" : "Continue"}
      </button>
    </div>}
    {open && valid && busy(date, time) && <p role="status" className={styles.warning}>
      {ru ? "Это время уже занято в канале." : "This time is already taken in the channel."}
    </p>}
  </>;
}
