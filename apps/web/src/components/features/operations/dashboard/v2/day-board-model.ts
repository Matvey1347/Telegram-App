import type { TelegramDashboardCalendar, TelegramPublicationSlotOccurrence } from "@telegram-system/shared";
import { channelLocalDateKey, channelLocalTime } from "@/lib/features/growth/telegram-ad-sales";
import type { DayItem } from "./day-calendar-model";

export type BoardMode = "ads" | "all";
type Slot = Pick<TelegramPublicationSlotOccurrence, "state" | "kind" | "slotId"> & { at: string };
/** `underTop`: the place is free, but another ad was promised the top at that moment. */
/** `taken`: a slot is occupied by something this view has no entry for, or may not name. */
/** `past`: times of the slots that went by with nothing in them. */
export type BoardCell = { items: DayItem[]; free: (Omit<Slot, "state"> & { underTop: boolean })[]; taken: boolean; past: string[];
  /** Deals and VPs over several channels in a row, starting in this one. `rest`: the items outside them. */
  blocks: (Place & { items: DayItem[] })[]; rest: DayItem[];
  /** Where the rest of the cell stands; null when blocks cover the whole of it. */
  place: Place | null };
type Place = { lane: number; span: number };
/**
 * `labels`: what stands above the columns, never twice the same. `lanes`: how many tracks a column
 * takes: another sale of a block's minute stands beside the block instead of tearing it.
 */
export type Board = { columns: string[]; labels: string[]; lanes: number[]; rows: { channelId: string; cells: BoardCell[] }[]; free: number };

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
  // Real minutes, not clock times: 02:30 comes twice on an autumn night. A post still
  // belongs to the slot it came out a few seconds after.
  const minuteOf = (at: string) => Math.floor(Date.parse(at) / 60_000);
  // Each minute is inspected across multiple cells. Format it once per board.
  const clock = new Map<number, string>();
  const clockOf = (minute: number) => {
    const time = clock.get(minute) ?? channelLocalTime(new Date(minute * 60_000), timezone);
    clock.set(minute, time);
    return time;
  };
  const hourOf = (minute: number) => minute - Number(clockOf(minute).slice(3));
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
    return id ? `${id} ${minuteOf(plannedOf(item))}` : null;
  };
  const channelsOf = new Map<string, Set<string>>();
  for (const item of items) {
    const key = onDay(plannedOf(item)) && blockKey(item);
    if (key) channelsOf.set(key, (channelsOf.get(key) ?? new Set()).add(item.channelId));
  }
  const inSeveral = (item: DayItem) => (channelsOf.get(blockKey(item) ?? "")?.size ?? 0) > 1;
  const placeOf = (item: DayItem) => {
    // One rule for the day and the week: a VP stands at its plan, whatever slots the server marked with it.
    // Its channels come out seconds or minutes apart, the block stays one.
    if (item.kind === "VP") return plannedOf(item);
    if (mode !== "week") return mode === "all" && item.kind === "CONTENT" ? item.at : plannedOf(item);
    if (item.ad && weekSlots.has(Date.parse(item.ad.scheduledAt))) return item.ad.scheduledAt;
    return (item.managedPostId && reservations.get(item.managedPostId)) || plannedOf(item);
  };
  const byChannel = new Map(channelIds.map((id) => [id, (slots?.[id] ?? [])
    .filter((slot) => onDay(slot.scheduledAt)).map(({ state, scheduledAt, slotId, kind }) => ({ state, at: scheduledAt, slotId, kind }))]));
  const slotsOf = (channelId: string): Slot[] => byChannel.get(channelId) ?? [];
  const timeOf = (item: DayItem) => minuteOf(placeOf(item));
  const slotTimes = new Set(channelIds.flatMap((id) => slotsOf(id).map((slot) => `${id} ${minuteOf(slot.at)}`)));
  const inSlot = (item: DayItem) => slotTimes.has(`${item.channelId} ${timeOf(item)}`);
  const shown = items.filter((item) => onDay(placeOf(item)) && (mode !== "ads" || item.kind !== "CONTENT" || inSlot(item)));
  const ownTimes = new Set(shown.filter((item) => mode === "all" && item.kind !== "CONTENT" && (inSeveral(item) || !inSlot(item))).map(timeOf));
  // Everything of that very minute stands in its column; the rest of the hour keeps to the hour's.
  // The week sets days side by side, so its rows are clock times.
  const columnOf = (minute: number) => mode === "week" ? clockOf(minute)
    : mode === "ads" || ownTimes.has(minute) ? `${minute}` : `hour ${hourOf(minute)}`;
  const itemColumn = (item: DayItem) => columnOf(timeOf(item));
  const firstTimes = new Map<string, number>();
  for (const minute of [...channelIds.flatMap((id) => slotsOf(id).map((slot) => minuteOf(slot.at))), ...shown.map(timeOf)])
    firstTimes.set(columnOf(minute), Math.min(minute, firstTimes.get(columnOf(minute)) ?? Infinity));
  const allColumns = [...firstTimes.keys()].sort((a, b) => firstTimes.get(a)! - firstTimes.get(b)!);
  // Next to an own column "12:00" would name two of them, so the rest of the hour is called by its first entry.
  const splitHours = new Set([...ownTimes].map((minute) => `hour ${hourOf(minute)}`));
  const labelOf = (column: string) => {
    const time = clockOf(firstTimes.get(column)!);
    return column.startsWith("hour") && !splitHours.has(column) ? `${time.slice(0, 2)}:00` : time;
  };

  let free = 0;
  const rows = channelIds.map((channelId) => {
    const own = shown.filter((item) => item.channelId === channelId);
    const ownSlots = slotsOf(channelId);
    const tops = channelTops(channelId, items, carriedTops);
    const busy = new Set(own.map(timeOf));
    const cells = allColumns.map((column): BoardCell => {
      const cellSlots = ownSlots.filter((slot) => columnOf(minuteOf(slot.at)) === column && !busy.has(minuteOf(slot.at)))
        .map((slot) => ({ ...slot, time: Date.parse(slot.at) }));
      const open = cellSlots.filter((slot) => slot.state === "AVAILABLE" && slot.time > now.getTime());
      free += open.length;
      const cellItems = own.filter((item) => itemColumn(item) === column);
      return {
        items: cellItems, rest: cellItems, blocks: [], place: { lane: 0, span: 1 },
        free: open.map(({ at, time, kind, slotId }) => ({ at, kind, slotId, underTop: tops.some((top) => time >= top.from && time < top.to) })),
        taken: cellSlots.some((slot) => slot.state === "OCCUPIED"),
        past: cellSlots.filter((slot) => slot.state === "PAST" || (slot.state === "AVAILABLE" && slot.time <= now.getTime())).map(({ at }) => at),
      };
    });
    return { channelId, cells };
  });
  // The week reads empty cells itself: there they mark the channel's regular times.
  if (mode === "week") return { columns: allColumns, labels: allColumns, lanes: allColumns.map(() => 1), rows, free };
  const kept = allColumns.map((_, index) => rows.some(({ cells }) => hasRest(cells[index])));
  const columns = allColumns.filter((_, index) => kept[index]);
  const shownRows = rows.map(({ channelId, cells }) => ({ channelId, cells: cells.filter((_, index) => kept[index]) }));
  const names = columns.map(labelOf);
  return {
    columns, rows: shownRows, free,
    // The clock went back: the second 02:30 of the night says so.
    labels: names.map((name, index) => names.indexOf(name) < index ? `${name} (2)` : name),
    lanes: columns.map((_, index) => layBlocks(shownRows.map(({ cells }) => cells[index]), blockKey)),
  };
}

const hasRest = ({ rest, free, past, taken }: BoardCell) => rest.length > 0 || free.length > 0 || past.length > 0 || taken;

/** Joins each deal or VP of one column over neighbouring rows and returns how many lanes the column needs. */
function layBlocks(cells: BoardCell[], blockKey: (item: DayItem) => string | null) {
  const used = cells.map(() => new Set<number>());
  const freeLane = (from: number, to: number) => {
    let lane = 0;
    while (used.slice(from, to).some((row) => row.has(lane))) lane++;
    used.slice(from, to).forEach((row) => row.add(lane));
    return lane;
  };
  const placed: { place: Place; from: number; to: number }[] = [];
  cells.forEach((cell, from) => {
    for (const first of cell.items) {
      const key = blockKey(first);
      if (!key || !cell.rest.includes(first)) continue;
      const block = [first];
      for (let row = from + 1; row < cells.length; row++) {
        const same = cells[row].rest.find((item) => blockKey(item) === key);
        if (!same) break;
        block.push(same);
      }
      if (block.length < 2) continue;
      const to = from + block.length;
      for (const row of cells.slice(from, to)) row.rest = row.rest.filter((item) => !block.includes(item));
      const place = { lane: freeLane(from, to), span: 1, items: block };
      cell.blocks.push(place);
      placed.push({ place, from, to });
    }
  });
  cells.forEach((cell, row) => {
    cell.place = used[row].size && !hasRest(cell) ? null : { lane: freeLane(row, row + 1), span: 1 };
    if (cell.place) placed.push({ place: cell.place, from: row, to: row + 1 });
  });
  const lanes = Math.max(1, ...used.flatMap((row) => [...row].map((lane) => lane + 1)));
  // Where nothing stands beside it, an entry takes the whole column.
  for (const { place, from, to } of placed) {
    while (place.lane + place.span < lanes && !used.slice(from, to).some((row) => row.has(place.lane + place.span))) {
      used.slice(from, to).forEach((row) => row.add(place.lane + place.span));
      place.span++;
    }
  }
  // The room left beside a block reads as an empty cell, not as a hole in the grid.
  cells.forEach((cell, row) => {
    const lane = [...Array(lanes).keys()].find((index) => !used[row].has(index));
    if (!cell.place && lane !== undefined) cell.place = { lane, span: 1 };
  });
  return lanes;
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


/** An hour can contain several posts. Only the same real minute is a slot conflict. */
export const boardPostMinute = (item: DayItem) => Math.floor(Date.parse(item.at) / 60_000);

export function isBoardConflictPost(item: DayItem, now: Date) {
  return item.kind === "CONTENT" && !item.ad && item.status === "SCHEDULED" && Boolean(item.managedPostId)
    && Date.parse(item.scheduledAt ?? item.at) > now.getTime();
}

export function groupBoardPosts(items: DayItem[], now: Date): DayItem[][] {
  const groups: DayItem[][] = [];
  const postsByMinute = new Map<number, DayItem[]>();
  for (const item of items) {
    if (!isBoardConflictPost(item, now)) {
      groups.push([item]);
      continue;
    }
    const minute = boardPostMinute(item);
    const existing = postsByMinute.get(minute);
    if (existing) existing.push(item);
    else {
      const group = [item];
      postsByMinute.set(minute, group);
      groups.push(group);
    }
  }
  return groups;
}
