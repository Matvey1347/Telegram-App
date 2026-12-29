import type { TelegramAdAvailabilitySlot } from "@telegram-system/shared";
import type { CreateSlot } from "@/hooks/use-create-request";
import { channelLocalDateKey, channelLocalTime } from "@/lib/features/growth/telegram-ad-sales";

/** The calendar place a new sale starts from. `time` is set when the place has an exact time. */
export type AdSaleSeedSlot = Pick<
  TelegramAdAvailabilitySlot,
  "scheduledAt" | "timezone" | "state" | "inventoryOpportunityKey"
> & { channelId: string | null; time?: string };

export function adSaleSeedFromSlot(slot: CreateSlot, timezone: string): AdSaleSeedSlot {
  const place = slot.channelId === null ? { day: slot.day }
    : { day: channelLocalDateKey(slot.at, timezone), time: channelLocalTime(slot.at, timezone) };
  return {
    channelId: slot.channelId, timezone, state: "AVAILABLE",
    // Noon UTC carries the workspace-local day, like a day picked by hand in the calendar.
    scheduledAt: `${place.day}T12:00:00.000Z`,
    time: place.time,
  };
}
