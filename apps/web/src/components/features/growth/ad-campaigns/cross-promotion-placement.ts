import type { TelegramAdProduct } from "@telegram-system/shared";
import { zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";
import type { CrossPromotionPlacementSettingsValue } from "./cross-promotion-placement-settings";
import { crossPromotionPlacementProduct } from "./cross-promotion-plan-summary";

/** What the API stores for one channel of a mutual promotion: its format, time and the end of its display. */
export function crossPromotionPlacement({ channelId, settings, date, time, timezone, products }: {
  channelId: string;
  settings: CrossPromotionPlacementSettingsValue;
  /** Used by a channel without its own date or time. */
  date: string;
  time: string;
  timezone: string;
  products: Record<string, TelegramAdProduct[]>;
}) {
  const formatId = settings.formatIds[channelId] ?? "";
  const product = crossPromotionPlacementProduct(products, channelId, formatId);
  const scheduledAt = zonedDateTimeToUtc(settings.dates?.[channelId] || date, settings.times[channelId] || time, timezone);
  const valid = Number.isFinite(scheduledAt.getTime());
  const deleteAfterHours = product?.deleteAfterHours ?? product?.feedDurationHours;
  return {
    telegramChannelId: channelId,
    telegramAdProductId: formatId || null,
    scheduledAt: valid ? scheduledAt.toISOString() : "",
    deleteAt: valid && deleteAfterHours && deleteAfterHours > 0
      ? new Date(scheduledAt.getTime() + deleteAfterHours * 3_600_000).toISOString()
      : null,
    expectedViews: product?.estimatedViews ?? null,
  };
}
