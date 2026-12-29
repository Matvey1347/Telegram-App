import type { SalePlacementDraft } from "./ad-sale-types";

/** Nobody chose the time: the window put it there and it still stands. A linked post brings its own time. */
export const isTimeOpen = (item: SalePlacementDraft) =>
  !item.telegramPostId && item.autoTime?.time === item.time;

/** A time from a draft older than the mark: the window may have put it there, so a person confirms it once. It is never moved. */
export const isTimeUnconfirmed = (item: SalePlacementDraft) =>
  !item.telegramPostId && item.autoTime === undefined;

/** An open time that is not known to be free is not an answer yet, and neither is an unconfirmed one. */
export const isTimeUnanswered = (item: SalePlacementDraft) =>
  isTimeUnconfirmed(item) || isTimeOpen(item) && !item.autoTime!.free;

const same = (items: readonly SalePlacementDraft[]) =>
  items.length > 0 && items.every((item) => item.time === items[0].time);

/**
 * Where a new placement takes its time from. A time chosen for a day holds for the channels added to that day;
 * on another day the same time is only a proposal. `byDay` also looks at the day first when the days differ.
 */
export function inheritedPlacementTime({ current, channelId, date, slot, byDay }: {
  current: readonly SalePlacementDraft[];
  channelId: string;
  date: string;
  /** The exact place the window was opened for. */
  slot: { channelId?: string | null; date?: string; time?: string };
  byDay: boolean;
}): Pick<SalePlacementDraft, "time" | "autoTime"> {
  const day = current.filter((item) => item.date === date);
  const source = same(current) ? current : byDay && same(day) ? day : [];
  const time = source[0]?.time ?? slot.time ?? "12:00";
  if (source.length && day.some(isTimeUnconfirmed)) return { time, autoTime: undefined };
  const chosen = source.length
    ? day.length > 0 && !day.some(isTimeOpen)
    : !current.length && Boolean(slot.time) && date === slot.date && (!slot.channelId || slot.channelId === channelId);
  return { time, autoTime: chosen ? null : { time, free: false } };
}

/**
 * Checks the open times against the free ones. A suggestion stays while it is free in the same channels, otherwise
 * the earliest free time takes its place; a chosen time is never touched.
 */
export function settleOpenTimes(placements: SalePlacementDraft[], freeOn: (days: string[]) => string[]) {
  const channels = new Set(placements.map((item) => item.channelId)).size;
  const holds = (item: SalePlacementDraft, list: string[]) =>
    !isTimeUnanswered(item) && list.includes(item.time) && (item.autoTime!.channels ?? channels) === channels;
  // One time for all days while none is chosen, afterwards each open day has its own.
  const common = placements.every(isTimeOpen) ? freeOn([...new Set(placements.map((item) => item.date))]) : null;
  const allHold = common && same(placements) && placements.every((item) => holds(item, common));
  let changed = false;
  const next = placements.map((item) => {
    if (!isTimeOpen(item)) return item;
    const list = common ?? freeOn([item.date]);
    if (allHold ?? holds(item, list)) return item;
    const time = list[0] ?? item.time, free = list.length > 0;
    if (time === item.time && item.autoTime!.free === free && item.autoTime!.channels === channels) return item;
    changed = true;
    return { ...item, time, autoTime: { time, free, channels } };
  });
  return changed ? next : placements;
}
