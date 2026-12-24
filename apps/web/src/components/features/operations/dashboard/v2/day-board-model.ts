import type { TelegramDashboardCalendar } from "@telegram-system/shared";
import { channelLocalDateKey, channelLocalTime } from "@/lib/features/growth/telegram-ad-sales";
import type { DayItem } from "./day-calendar-model";

export type BoardMode = "ads" | "all";
type Slot = { state: "AVAILABLE" | "OCCUPIED" | "PAST"; at: string };
/** `underTop`: the place is free, but another ad was promised the top at that moment. */
/** `taken`: the slot is occupied by something this view has no entry for. */
export type BoardCell = { items: DayItem[]; free: { at: string; underTop: boolean }[]; taken: boolean; past: boolean };
export type Board = { columns: string[]; rows: { channelId: string; cells: BoardCell[] }[]; free: number };

/**
 * Channels × times of one local day. Ad mode shows the ad slots with whatever took them, plus ads
 * and VPs outside the slots; the full mode groups everything by hour, so a busy day stays readable.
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
  const placeOf = (item: DayItem) => (mode === "ads" ? item.ad?.scheduledAt ?? item.at : item.at);
  const byChannel = new Map(channelIds.map((id) => [id, (slots?.[id] ?? [])
    .filter((slot) => onDay(slot.scheduledAt)).map(({ state, scheduledAt }) => ({ state, at: scheduledAt }))]));
  const slotsOf = (channelId: string): Slot[] => byChannel.get(channelId) ?? [];
  const inSlot = new Set(channelIds.flatMap((id) => slotsOf(id).map((slot) => `${id} ${Date.parse(slot.at)}`)));
  const shown = items.filter((item) => onDay(placeOf(item))
    && (mode !== "ads" || item.kind !== "CONTENT" || inSlot.has(`${item.channelId} ${Date.parse(item.at)}`)));
  const columns = [...new Set([
    ...channelIds.flatMap((id) => slotsOf(id).map((slot) => columnOf(slot.at))),
    ...shown.map((item) => columnOf(placeOf(item))),
  ])].sort();

  let free = 0;
  const rows = channelIds.map((channelId) => {
    const own = shown.filter((item) => item.channelId === channelId);
    const ownSlots = slotsOf(channelId);
    const tops = channelTops(channelId, items, carriedTops);
    const cells = columns.map((column): BoardCell => {
      const cellItems = own.filter((item) => columnOf(placeOf(item)) === column);
      const cellSlots = ownSlots.filter((slot) => columnOf(slot.at) === column);
      const open = cellSlots.map((slot) => ({ ...slot, time: Date.parse(slot.at) })).filter(({ state, time }) =>
        state === "AVAILABLE" && time > now.getTime() && !own.some((item) => Date.parse(placeOf(item)) === time));
      free += open.length;
      return {
        items: cellItems,
        free: open.map(({ at, time }) => ({ at, underTop: tops.some((top) => time >= top.from && time < top.to) })),
        taken: cellSlots.some((slot) => slot.state === "OCCUPIED" && Date.parse(slot.at) > now.getTime()),
        past: cellSlots.length > 0,
      };
    });
    return { channelId, cells };
  });
  return { columns, rows, free };
}

export function channelTops(channelId: string, items: DayItem[], carriedTops: TelegramDashboardCalendar["carriedTops"] = []) {
  return [
    ...items.flatMap(({ ad, at, channelId: owner }) =>
      ad?.topMinutes && owner === channelId ? [{ from: Date.parse(at), to: Date.parse(at) + ad.topMinutes * 60_000 }] : []),
    // Yesterday's late ads are not on the board, but their time on top reaches into it.
    ...carriedTops.filter((top) => top.channelId === channelId).map(({ until }) => ({ from: -Infinity, to: Date.parse(until) })),
  ];
}
