import type { TelegramDashboardCalendar, TelegramPublicationSlotOccurrence } from "@telegram-system/shared";
import { channelLocalDateKey, channelLocalTime } from "@/lib/features/growth/telegram-ad-sales";
import type { DayItem } from "./day-calendar-model";

export type BoardMode = "ads" | "all";
type Slot = Pick<TelegramPublicationSlotOccurrence, "state" | "kind" | "slotId"> & { at: string };
/** `underTop`: the place is free, but another ad was promised the top at that moment. */
/** `taken`: the slot is occupied by something this view has no entry for. */
/** `off`: ads and VPs whose time is not a slot of this channel's schedule. */
export type BoardCell = { items: DayItem[]; off: DayItem[]; free: (Omit<Slot, "state"> & { underTop: boolean })[]; taken: boolean; past: boolean;
  /** One deal or VP over several channels in a row: the first cell holds them all, the rest are skipped. */
  block?: DayItem[]; merged?: boolean };
/** `labels`: what stands above the columns; a deal over several channels has a column with its own time. */
export type Board = { columns: string[]; labels: string[]; rows: { channelId: string; cells: BoardCell[] }[]; free: number };

/**
 * Channels × times of one local day. Ad mode has a column per ad slot; an ad or VP outside the
 * channel's schedule stands under the last slot before it, so it neither adds a column nor takes a
 * place. The full mode groups everything by hour, so a busy day stays readable, and a deal or VP
 * of several channels gets a column of its own when other entries would tear it apart. Columns with
 * nothing left to show are dropped.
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
  const channelsOf = new Map<string, Set<string>>();
  for (const item of items) {
    const key = onDay(plannedOf(item)) && blockKey(item);
    if (key) channelsOf.set(key, (channelsOf.get(key) ?? new Set()).add(item.channelId));
  }
  const inSeveral = (item: DayItem) => (channelsOf.get(blockKey(item) ?? "")?.size ?? 0) > 1;
  const placeOf = (item: DayItem) => {
    // Channels of one deal or VP come out seconds or minutes apart, the block stays one.
    if (mode === "all") return inSeveral(item) ? plannedOf(item) : item.at;
    if (mode === "ads") return plannedOf(item);
    if (item.ad && weekSlots.has(Date.parse(item.ad.scheduledAt))) return item.ad.scheduledAt;
    return (item.managedPostId && reservations.get(item.managedPostId)) || item.at;
  };
  const byChannel = new Map(channelIds.map((id) => [id, (slots?.[id] ?? [])
    .filter((slot) => onDay(slot.scheduledAt)).map(({ state, scheduledAt, slotId, kind }) => ({ state, at: scheduledAt, slotId, kind }))]));
  const slotsOf = (channelId: string): Slot[] => byChannel.get(channelId) ?? [];
  const inSlot = new Set(channelIds.flatMap((id) => slotsOf(id).map((slot) => `${id} ${Date.parse(slot.at)}`)));
  const isOff = (item: DayItem) => mode === "ads" && !inSlot.has(`${item.channelId} ${Date.parse(placeOf(item))}`);
  const shown = items.filter((item) => onDay(placeOf(item)) && (item.kind !== "CONTENT" || !isOff(item)));
  const timeOf = (item: DayItem) => channelLocalTime(placeOf(item), timezone);
  const ownTimes = new Set(mode === "week" ? [] : shown
    .filter((item) => inSeveral(item) && (mode === "all" || isOff(item))).map(timeOf));
  // Every deal and VP of that minute stands there, so other entries of the hour do not mix in.
  const ownColumn = (item: DayItem) => item.kind !== "CONTENT" && ownTimes.has(timeOf(item)) ? `${timeOf(item)} +` : null;
  const itemColumn = (item: DayItem) => ownColumn(item) ?? columnOf(placeOf(item));
  const allColumns = [...new Set([
    ...channelIds.flatMap((id) => slotsOf(id).map((slot) => columnOf(slot.at))),
    ...shown.filter((item) => !isOff(item) || ownColumn(item)).map(itemColumn),
  ])].sort();
  // A day without a single slot still has one unnamed column for the deals made outside a schedule.
  if (!allColumns.length && shown.length) allColumns.push("");
  const offColumn = (item: DayItem) => ownColumn(item) ?? allColumns.findLast((column) => !column.includes("+") && column <= columnOf(placeOf(item))) ?? allColumns[0];

  let free = 0;
  const rows = channelIds.map((channelId) => {
    const own = shown.filter((item) => item.channelId === channelId);
    const ownSlots = slotsOf(channelId);
    const tops = channelTops(channelId, items, carriedTops);
    const cells = allColumns.map((column): BoardCell => {
      const cellItems = own.filter((item) => !isOff(item) && itemColumn(item) === column);
      const cellSlots = ownSlots.filter((slot) => columnOf(slot.at) === column);
      const open = cellSlots.map((slot) => ({ ...slot, time: Date.parse(slot.at) })).filter(({ state, time }) =>
        state === "AVAILABLE" && time > now.getTime() && !own.some((item) => Date.parse(placeOf(item)) === time));
      free += open.length;
      return {
        items: cellItems,
        off: own.filter((item) => isOff(item) && offColumn(item) === column),
        free: open.map(({ at, time, kind, slotId }) => ({ at, kind, slotId, underTop: tops.some((top) => time >= top.from && time < top.to) })),
        taken: cellSlots.some((slot) => slot.state === "OCCUPIED" && Date.parse(slot.at) > now.getTime()
          && !own.some((item) => Date.parse(placeOf(item)) === Date.parse(slot.at))),
        past: cellSlots.length > 0,
      };
    });
    return { channelId, cells };
  });
  // The week reads empty cells itself: there they mark the channel's regular times.
  if (mode === "week") return { columns: allColumns, labels: allColumns, rows, free };
  const kept = allColumns.map((_, index) => rows.some(({ cells }) => {
    const cell = cells[index];
    return cell.items.length > 0 || cell.off.length > 0 || cell.free.length > 0 || cell.taken;
  }));
  const columns = allColumns.filter((_, index) => kept[index]);
  const shownRows = rows.map(({ channelId, cells }) => ({ channelId, cells: cells.filter((_, index) => kept[index]) }));
  mergeBlocks(shownRows);
  return { columns, labels: columns.map((column) => column.split(" ")[0]), rows: shownRows, free };
}

/** The same deal, or the same publication of a VP, at the same planned time. */
function blockKey({ ad, promotion, at, scheduledAt }: DayItem) {
  if (ad) return `sale:${ad.adSaleId}:${ad.scheduledAt}`;
  return promotion ? `vp:${promotion.id}:${scheduledAt ?? at}` : null;
}

function mergeBlocks(rows: Board["rows"]) {
  const only = (cell: BoardCell) => {
    const entries = [...cell.items, ...cell.off];
    return entries.length === 1 && !cell.free.length ? entries[0] : null;
  };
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
