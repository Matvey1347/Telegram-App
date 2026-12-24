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

/** Checks the open times against the free ones and moves them where needed; a chosen time is never touched. */
export function settleOpenTimes(placements: SalePlacementDraft[], free: (days: string[]) => string[]) {
  const open = placements.filter(isTimeOpen);
  // One time for all days while none is chosen, afterwards each open day has its own.
  const common = open.length === placements.length ? free([...new Set(placements.map((item) => item.date))]) : null;
  let changed = false;
  const next = placements.map((item) => {
    if (!isTimeOpen(item)) return item;
    const list = common ?? free([item.date]);
    const time = list.includes(item.time) ? item.time : (list.at(-1) ?? item.time);
    if (time === item.time && item.autoTime!.free === list.length > 0) return item;
    changed = true;
    return { ...item, time, autoTime: { time, free: list.length > 0 } };
  });
  return changed ? next : placements;
}
