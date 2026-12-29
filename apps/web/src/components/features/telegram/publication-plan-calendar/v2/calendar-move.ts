import { PROMOTION_SCHEDULE_KEYS } from "@telegram-system/shared";
import { telegramAdSalesApi, telegramChannelsApi } from "@/lib/api";
import { crossPromotionPlansApi } from "@/lib/features/growth/cross-promotion-plans-api";
import { zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";
import { workspaceCan } from "@/lib/features/workspace/workspace-can";
import { calendarDateKey, calendarDisplayTime } from "../publication-calendar-index";
import type { Event } from "./calendar-data";

// The calendar serializes plan:publication:channel:instant. Only publications
// with an explicit id can use the time-only API. Legacy plans keep their editor.
function publicationId(event: Event) {
  const prefix = event.crossPromotionPlanId + ":";
  const suffix = ":" + event.channelId + ":" + event.scheduledAt;
  if (!event.publicationId && (!event.id.startsWith(prefix) || !event.id.endsWith(suffix))) return;
  const id = event.publicationId ?? event.id.slice(prefix.length, -suffix.length);
  if (id && id !== "legacy-publisher-publication" && !/^publisher-publication-\d+$/.test(id)) return id;
}

export function canMove(e: Event, access: Parameters<typeof workspaceCan>[0], now: number) {
  if (!(Date.parse(e.scheduledAt) > now) || e.placement?.publishedAt ||
      e.status === "PUBLISHING" || e.status === "PUBLISHED") return false;
  if (e.kind === "AD") return !!e.adSaleId && workspaceCan(access,"adSales.sales.view") &&
    workspaceCan(access,"adSales.sales.editOwn","adSales.sales.editAny");
  if (e.kind === "VP") return workspaceCan(access,...PROMOTION_SCHEDULE_KEYS) && !!e.crossPromotionPlanId && !!publicationId(e) &&
    workspaceCan(access,"advertising.editOwn","advertising.editAny");
  return workspaceCan(access,"posts.schedule") && e.status === "SCHEDULED";
}

export function targetTime(day: string, time: string, zone: string) {
  const date = zonedDateTimeToUtc(day,time,zone);
  if (!Number.isFinite(date.getTime())) return null;
  const iso = date.toISOString();
  return calendarDateKey(iso,zone) === day && calendarDisplayTime(iso,zone) === time ? iso : null;
}

export async function moveOne(e: Event, to: string) {
  if (e.kind === "AD" && e.adSaleId) {
    // A time edit preserves reservations. POST /reschedule would schedule
    // reserved inventory and rejects the SCHEDULED -> SCHEDULED transition.
    if (!e.placementUpdatedAt) throw new Error("Refresh the placement before moving it");
    await telegramAdSalesApi.updatePlacement(e.adSaleId,e.id,{ scheduledAt:to, expectedUpdatedAt:e.placementUpdatedAt });
  } else if (e.kind === "CONTENT" && e.status === "SCHEDULED") {
    await telegramChannelsApi.scheduleManagedPost(e.channelId,e.id,to);
  } else if (e.kind === "VP" && e.crossPromotionPlanId && publicationId(e)) {
    const result = await crossPromotionPlansApi.movePublicationTimes(e.crossPromotionPlanId,publicationId(e)!,e.scheduledAt,to);
    return result.channels;
  } else throw new Error("Publication is unavailable");
  return [];
}
