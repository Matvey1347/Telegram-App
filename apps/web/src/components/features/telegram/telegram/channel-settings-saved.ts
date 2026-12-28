import type { TelegramChannelPublicationScheduleAssignment } from "@telegram-system/shared";
import type { TelegramChannelSourceAccess } from "@/lib/api";
import type { ChannelPublicationScheduleDraft } from "./channel-publication-schedule-settings";

/** The saved publication plan as the settings show it before any change. */
export function savedPublicationSchedule(assignment: TelegramChannelPublicationScheduleAssignment | null | undefined): ChannelPublicationScheduleDraft {
  return {
    scheduleId: assignment?.scheduleId ?? "",
    selectedSlotIds:
      assignment?.selectionMode === "FULL"
        ? assignment.schedule.slots.map((slot) => slot.id)
        : (assignment?.selectedSlotIds ?? []),
  };
}

/** The order in which the slots were ticked does not matter. */
export function samePublicationSchedule(a: ChannelPublicationScheduleDraft, b: ChannelPublicationScheduleDraft) {
  const key = ({ scheduleId, selectedSlotIds }: ChannelPublicationScheduleDraft) => JSON.stringify([scheduleId, [...selectedSlotIds].sort()]);
  return key(a) === key(b);
}

/** The saved bot publishers of a channel: the primary first, then the reserves. */
export function savedPublisherOrder(sources: TelegramChannelSourceAccess[]) {
  return sources
    .filter((source) => source.sourceType === "BOT" && source.publishingOrder != null)
    .sort((a, b) => a.publishingOrder! - b.publishingOrder!)
    .map((bot) => bot.sourceId);
}
