import type { TelegramAdProduct, TelegramAdSale } from "@telegram-system/shared";
import { channelLocalDateKey, channelLocalTime, isValidZonedDateTimeInput, zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";
import { placementFormatId } from "../ad-format-choice";
import type { PlacementDraft } from "../ad-sales-sale-detail-editors";

type Placement = TelegramAdSale["placements"][number];

/** The placement with the date typed for it. */
export function withDraftTime(placement: Placement, draft?: PlacementDraft): Placement {
  return draft && isValidZonedDateTimeInput(draft.date, draft.time)
    ? { ...placement, scheduledAt: zonedDateTimeToUtc(draft.date, draft.time, draft.timezone).toISOString() } : placement;
}

/**
 * The date or time typed for several placements at once. It names one moment, read in `timezone`; a placement
 * of another zone gets the same moment on its own clock. What is not typed stays as this placement has it.
 */
export function withSharedTime(draft: PlacementDraft, typed: { date?: string; time?: string }, timezone = draft.timezone): PlacementDraft {
  if (!typed.date && !typed.time) return draft;
  if (timezone === draft.timezone) return { ...draft, date: typed.date || draft.date, time: typed.time || draft.time };
  const current = zonedDateTimeToUtc(draft.date, draft.time, draft.timezone);
  const at = zonedDateTimeToUtc(typed.date || channelLocalDateKey(current, timezone), typed.time || channelLocalTime(current, timezone), timezone);
  // An unfinished date is left as typed: the save refuses it and nothing else is lost.
  if (Number.isNaN(at.getTime())) return { ...draft, date: typed.date || draft.date, time: typed.time || draft.time };
  return { ...draft, date: channelLocalDateKey(at, draft.timezone), time: channelLocalTime(at, draft.timezone) };
}

/** The placement on the terms chosen but not saved yet: its format, feed and time on top. */
export function withDraftFormat(placement: Placement, draft: PlacementDraft | undefined, productsByChannelId: Record<string, TelegramAdProduct[]>): Placement {
  if (!draft) return placement;
  if (draft.telegramAdProductId === placementFormatId(placement)) {
    return draft.topDurationMinutes === placement.topDurationMinutesSnapshot ? placement : { ...placement, topDurationMinutesSnapshot: draft.topDurationMinutes };
  }
  const product = productsByChannelId[placement.telegramChannelId]?.find((item) => item.id === draft.telegramAdProductId);
  return { ...placement, topDurationMinutesSnapshot: product ? draft.topDurationMinutes ?? product.topDurationMinutes : null,
    feedDurationHoursSnapshot: product?.feedDurationHours ?? null, deleteAfterHoursSnapshot: product?.deleteAfterHours ?? null, isPermanentSnapshot: product?.isPermanent ?? false };
}
