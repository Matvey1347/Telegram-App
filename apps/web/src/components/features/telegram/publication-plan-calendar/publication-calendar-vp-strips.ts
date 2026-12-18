import type { TelegramPublicationPlanCalendarEvent } from "@telegram-system/shared";
import { calendarDateKey } from "./publication-calendar-index";

type CalendarEvent = TelegramPublicationPlanCalendarEvent;

export type VpStrip = {
  planKey: string;
  title: string;
  /** 1-based grid columns, end inclusive. */
  startColumn: number;
  endColumn: number;
  row: number;
  continuesBefore: boolean;
  continuesAfter: boolean;
  /** The earliest visible event of each channel, in channel order of appearance. */
  events: CalendarEvent[];
  views: number | undefined;
};

const planKeyOf = (event: CalendarEvent) => event.crossPromotionPlanId ?? event.id;
const isMultiDayVp = (event: CalendarEvent) =>
  event.kind === "VP" && !!event.crossPromotionPlanId && (event.crossPromotionDay?.count ?? 1) > 1;

/**
 * Multi-day VP events leave the day tiles and become one strip. Placements
 * that collide with another VP in the same channel and minute stay tiles too,
 * so the conflict marker keeps working; the strip still spans all its days.
 */
export function splitVpStripEvents(events: CalendarEvent[]) {
  const byMinute = new Map<string, Set<string>>();
  for (const event of events) {
    if (event.kind !== "VP") continue;
    const key = `${event.channelId}:${Math.floor(Date.parse(event.scheduledAt) / 60_000)}`;
    const plans = byMinute.get(key) ?? new Set<string>();
    plans.add(planKeyOf(event));
    byMinute.set(key, plans);
  }
  const stripEvents: CalendarEvent[] = [];
  const tileEvents: CalendarEvent[] = [];
  for (const event of events) {
    const key = `${event.channelId}:${Math.floor(Date.parse(event.scheduledAt) / 60_000)}`;
    const collides = (byMinute.get(key)?.size ?? 0) > 1;
    if (isMultiDayVp(event)) stripEvents.push(event);
    if (!isMultiDayVp(event) || collides) tileEvents.push(event);
  }
  return { stripEvents, tileEvents };
}

/**
 * Lays multi-day VPs over the visible week (`weekDayKeys`, 7 workspace-local
 * YYYY-MM-DD keys). Days come from the workspace timezone, never UTC. A VP is
 * clipped to the week; the arrows come from its own day numbering, so a VP
 * whose other days are outside the loaded range still shows them.
 */
export function layoutVpStrips(
  stripEvents: CalendarEvent[],
  weekDayKeys: string[],
  timezone: string,
): VpStrip[] {
  const columnOf = new Map(weekDayKeys.map((key, index) => [key, index + 1]));
  const plans = new Map<string, CalendarEvent[]>();
  for (const event of stripEvents) {
    if (!columnOf.has(calendarDateKey(event.scheduledAt, timezone))) continue;
    const list = plans.get(planKeyOf(event)) ?? [];
    list.push(event);
    plans.set(planKeyOf(event), list);
  }
  const strips: Omit<VpStrip, "row">[] = [];
  for (const [planKey, events] of plans) {
    const sorted = [...events].sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
    const columns = sorted.map((e) => columnOf.get(calendarDateKey(e.scheduledAt, timezone))!);
    const firstDay = Math.min(...sorted.map((e) => e.crossPromotionDay?.index ?? 1));
    const lastDay = Math.max(...sorted.map((e) => e.crossPromotionDay?.index ?? 1));
    const count = Math.max(...sorted.map((e) => e.crossPromotionDay?.count ?? 1));
    const perChannel = new Map<string, CalendarEvent>();
    for (const event of sorted) if (!perChannel.has(event.channelId)) perChannel.set(event.channelId, event);
    const views = sorted.map((e) => e.observedViews).filter((v): v is number => v != null);
    strips.push({
      planKey,
      title: sorted[0].title,
      startColumn: Math.min(...columns),
      endColumn: Math.max(...columns),
      continuesBefore: firstDay > 1,
      continuesAfter: lastDay < count,
      events: [...perChannel.values()],
      views: views.length ? Math.max(...views) : undefined,
    });
  }
  strips.sort((a, b) => a.startColumn - b.startColumn || b.endColumn - a.endColumn || a.planKey.localeCompare(b.planKey));
  const rowEnds: number[] = [];
  return strips.map((strip) => {
    let row = rowEnds.findIndex((end) => end < strip.startColumn);
    if (row === -1) row = rowEnds.length;
    rowEnds[row] = strip.endColumn;
    return { ...strip, row: row + 1 };
  });
}
