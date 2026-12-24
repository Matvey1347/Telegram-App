import type { TelegramAdAvailabilitySlot } from "@telegram-system/shared";
import type { CreateSlot } from "@/hooks/use-create-request";
import { channelLocalDateKey, channelLocalTime } from "@/lib/features/growth/telegram-ad-sales";

/** The calendar place a new sale starts from. `time` is set when the place has an exact time. */
export type AdSaleSeedSlot = Pick<
  TelegramAdAvailabilitySlot,
  "channelId" | "scheduledAt" | "timezone" | "state" | "inventoryOpportunityKey"
> & { time?: string };

export function adSaleSeedFromSlot({ channelId, at }: CreateSlot, timezone: string): AdSaleSeedSlot {
  return {
    channelId, timezone, state: "AVAILABLE",
    // Noon UTC carries the workspace-local day, like a day picked by hand in the calendar.
    scheduledAt: `${channelLocalDateKey(at, timezone)}T12:00:00.000Z`,
    time: channelLocalTime(at, timezone),
  };
}
