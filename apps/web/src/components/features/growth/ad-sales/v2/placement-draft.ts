import type { TelegramAdProduct, TelegramAdSale } from "@telegram-system/shared";
import { isValidZonedDateTimeInput, zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";
import type { PlacementDraft } from "../ad-sales-sale-detail-editors";

type Placement = TelegramAdSale["placements"][number];

/** The placement with the date typed for it. */
export function withDraftTime(placement: Placement, draft?: PlacementDraft): Placement {
  return draft && isValidZonedDateTimeInput(draft.date, draft.time)
    ? { ...placement, scheduledAt: zonedDateTimeToUtc(draft.date, draft.time, draft.timezone).toISOString() } : placement;
}

/** The format chosen but not saved yet: null is «no format», undefined means the stored one stays. */
export function draftProduct(placement: Placement, draft: PlacementDraft | undefined, productsByChannelId: Record<string, TelegramAdProduct[]>) {
  if (!draft || draft.telegramAdProductId === (placement.telegramAdProductId ?? "")) return undefined;
  if (!draft.telegramAdProductId) return null;
  return productsByChannelId[placement.telegramChannelId]?.find((item) => item.id === draft.telegramAdProductId);
}
