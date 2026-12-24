import type { TelegramDashboardCalendar, TelegramPublicationSlotOccurrence } from "@telegram-system/shared";
import { channelLocalDateKey, channelLocalTime } from "@/lib/features/growth/telegram-ad-sales";
import type { DayItem } from "./day-calendar-model";

export type BoardMode = "ads" | "all";
type Slot = Pick<TelegramPublicationSlotOccurrence, "state" | "kind" | "slotId"> & { at: string };
/** `underTop`: the place is free, but another ad was promised the top at that moment. */
/** `taken`: the slot is occupied by something this view has no entry for. */
/** `past`: times of the slots that went by with nothing in them. */
export type BoardCell = { items: DayItem[]; free: (Omit<Slot, "state"> & { underTop: boolean })[]; taken: boolean; past: string[];
  /** One deal or VP over several channels in a row: the first cell holds them all, the rest are skipped. */
  block?: DayItem[]; merged?: boolean };
/** `labels`: what stands above the columns. */
export type Board = { columns: string[]; labels: string[]; rows: { channelId: string; cells: BoardCell[] }[]; free: number };

/**
 * Channels × times of one local day. Ad mode has a column per ad slot, passed ones included, and one
 * per time of an ad or VP sold outside the slots: it takes no slot's place. The full mode groups
 * the rest by hour, so a busy day stays readable; there an ad or VP outside the slots or over
 * several channels has a column with its own time, and an hour left with nothing is dropped.
 */
export function buildBoard({ mode, day, timezone, now, channelIds, items, slots, carriedTops = [] }: {
  mode: BoardMode | "week"; day: string; timezone: string; now: Date; channelIds: string[]; items: DayItem[];
  slots?: TelegramDashboardCalendar["adSlotsByChannel"];
  carriedTops?: TelegramDashboardCalendar["carriedTops"];
}): Board {
  // Each instant is inspected across multiple cells. Format it once per board.
  const columnsByInstant = new Map<string, string>();
  const columnOf = (at: string) => {
    const cached = columnsByInstant.get(at);
    if (cached) return cached;
    const time = channelLocalTime(at, timezone);
    const column = mode !== "all" ? time : `${time.slice(0, 2)}:00`;
    columnsByInstant.set(at, column);
    return column;
  };
  const onDay = (at: string) => channelLocalDateKey(at, timezone) === day;
  // An ad belongs to the slot it was sold for, even when it was published a few minutes later.
  // Reserve by identity, never proximity. A history-only post a minute later is still its own row.
  const reservations = new Map<string, string>();
  const weekSlots = new Set<number>();
  if (mode === "week") {
    for (const id of channelIds) {
      for (const slot of slots?.[id] ?? []) {
        weekSlots.add(Date.parse(slot.scheduledAt));
        if (slot.postId) reservations.set(slot.postId, slot.scheduledAt);
      }
    }
  }
  // A delay within the day keeps the planned time; past midnight the entry stands on the day it really came out.
  const plannedOf = (item: DayItem) => {
    const planned = item.ad?.scheduledAt ?? item.scheduledAt ?? item.at;
    return channelLocalDateKey(planned, timezone) === channelLocalDateKey(item.at, timezone) ? planned : item.at;
  };
  /** The same deal, or the same publication of a VP, planned for the same minute. */
  const blockKey = (item: DayItem) => {
    const id = item.ad ? `sale:${item.ad.adSaleId}` : item.promotion && `vp:${item.promotion.id}`;
    return id ? `${id} ${channelLocalTime(plannedOf(item), timezone)}` : null;
  };
  const channelsOf = new Map<string, Set<string>>();
  for (const item of items) {
    const key = onDay(plannedOf(item)) && blockKey(item);
    if (key) channelsOf.set(key, (channelsOf.get(key) ?? new Set()).add(item.channelId));
  }
  const inSeveral = (item: DayItem) => (channelsOf.get(blockKey(item) ?? "")?.size ?? 0) > 1;
  const placeOf = (item: DayItem) => {
    // Channels of one deal or VP come out seconds or minutes apart, the block stays one.
    if (mode !== "week") return mode === "all" && item.kind === "CONTENT" ? item.at : plannedOf(item);
    if (item.ad && weekSlots.has(Date.parse(item.ad.scheduledAt))) return item.ad.scheduledAt;
    return (item.managedPostId && reservations.get(item.managedPostId)) || plannedOf(item);
  };
  const byChannel = new Map(channelIds.map((id) => [id, (slots?.[id] ?? [])
    .filter((slot) => onDay(slot.scheduledAt)).map(({ state, scheduledAt, slotId, kind }) => ({ state, at: scheduledAt, slotId, kind }))]));
  const slotsOf = (channelId: string): Slot[] => byChannel.get(channelId) ?? [];
  const timeOf = (item: DayItem) => channelLocalTime(placeOf(item), timezone);
  // By the minute people see: a post comes out a few seconds after its slot begins.
  const slotTimes = new Set(channelIds.flatMap((id) => slotsOf(id).map((slot) => `${id} ${channelLocalTime(slot.at, timezone)}`)));
  const inSlot = (item: DayItem) => slotTimes.has(`${item.channelId} ${timeOf(item)}`);
  const shown = items.filter((item) => onDay(placeOf(item)) && (mode !== "ads" || item.kind !== "CONTENT" || inSlot(item)));
  const ownTimes = new Set(shown.filter((item) => mode === "all" && item.kind !== "CONTENT" && (inSeveral(item) || !inSlot(item))).map(timeOf));
  // Every deal, VP and ad slot of that minute stands there; posts keep to their hour, so they do not mix in.
  const columnAt = (at: string, content: boolean) => {
    const time = channelLocalTime(at, timezone);
    return !content && ownTimes.has(time) ? `${time} +` : columnOf(at);
  };
  const itemColumn = (item: DayItem) => columnAt(placeOf(item), item.kind === "CONTENT");
  const firstTimes = new Map<string, string>();
  for (const [column, time] of [
    ...channelIds.flatMap((id) => slotsOf(id).map((slot) => [columnAt(slot.at, false), channelLocalTime(slot.at, timezone)])),
    ...shown.map((item) => [itemColumn(item), timeOf(item)]),
  ]) if (time < (firstTimes.get(column) ?? "24")) firstTimes.set(column, time);
  const allColumns = [...firstTimes.keys()].sort((a, b) => firstTimes.get(a)!.localeCompare(firstTimes.get(b)!) || b.length - a.length);
  // Next to such a column "12:00" would name two of them, so the rest of the hour is called by its first entry.
  const splitHours = new Set([...ownTimes].map((time) => time.slice(0, 2)));
  const labelOf = (column: string) => splitHours.has(column.slice(0, 2)) ? firstTimes.get(column)! : column;

  let free = 0;
  const rows = channelIds.map((channelId) => {
    const own = shown.filter((item) => item.channelId === channelId);
    const ownSlots = slotsOf(channelId);
    const tops = channelTops(channelId, items, carriedTops);
    const busy = new Set(own.map(timeOf));
    const cells = allColumns.map((column): BoardCell => {
      const cellSlots = ownSlots.filter((slot) => columnAt(slot.at, false) === column)
        .map((slot) => ({ ...slot, time: Date.parse(slot.at), busy: busy.has(channelLocalTime(slot.at, timezone)) }));
      const open = cellSlots.filter((slot) => slot.state === "AVAILABLE" && slot.time > now.getTime() && !slot.busy);
      free += open.length;
      return {
        items: own.filter((item) => itemColumn(item) === column),
        free: open.map(({ at, time, kind, slotId }) => ({ at, kind, slotId, underTop: tops.some((top) => time >= top.from && time < top.to) })),
        taken: cellSlots.some((slot) => slot.state === "OCCUPIED" && slot.time > now.getTime() && !slot.busy),
        past: cellSlots.filter((slot) => (slot.state === "PAST" || slot.time <= now.getTime()) && !slot.busy).map(({ at }) => at),
      };
    });
    return { channelId, cells };
  });
  // The week reads empty cells itself: there they mark the channel's regular times.
  if (mode === "week") return { columns: allColumns, labels: allColumns, rows, free };
  const kept = allColumns.map((_, index) => rows.some(({ cells }) => {
    const cell = cells[index];
    return cell.items.length > 0 || cell.free.length > 0 || cell.past.length > 0 || cell.taken;
  }));
  const columns = allColumns.filter((_, index) => kept[index]);
  const shownRows = rows.map(({ channelId, cells }) => ({ channelId, cells: cells.filter((_, index) => kept[index]) }));
  mergeBlocks(shownRows, blockKey);
  return { columns, labels: columns.map(labelOf), rows: shownRows, free };
}

function mergeBlocks(rows: Board["rows"], blockKey: (item: DayItem) => string | null) {
  const only = ({ items, free, past }: BoardCell) => items.length === 1 && !free.length && !past.length ? items[0] : null;
  for (let column = 0; column < (rows[0]?.cells.length ?? 0); column++) {
    let first: BoardCell | null = null;
    for (const { cells } of rows) {
      const cell = cells[column];
      const item = only(cell);
      const key = item && blockKey(item);
      const above = first && only(first);
      if (first && item && key && above && blockKey(above) === key) {
        first.block = [...(first.block ?? [above]), item];
        cell.merged = true;
      } else first = cell;
    }
  }
}

// Same delivery grace as telegram-dashboard-calendar. Deletion ends visibility immediately.
const DELIVERY_TOLERANCE_MS = 30_000;

export function channelTops(channelId: string, items: DayItem[], carriedTops: TelegramDashboardCalendar["carriedTops"] = []) {
  return [
    ...items.flatMap(({ ad, at, channelId: owner }) => {
      if (!ad?.topMinutes || owner !== channelId || ad.reason === "UNPUBLISHED") return [];
      const from = Date.parse(at);
      const promised = from + ad.topMinutes * 60_000 - DELIVERY_TOLERANCE_MS;
      return [{ from, to: ad.deletedAt ? Math.min(promised, Date.parse(ad.deletedAt)) : promised }];
    }),
    // Yesterday's late ads are not on the board, but their time on top reaches into it.
    ...carriedTops.filter((top) => top.channelId === channelId).map(({ until }) => ({ from: -Infinity, to: Date.parse(until) - DELIVERY_TOLERANCE_MS })),
  ];
}
