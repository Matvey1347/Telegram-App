import type { TelegramPublicationSlotOccurrence } from '@telegram-system/shared';
import type { TelegramPublicationSchedulesService } from './telegram-publication-schedules.service';

const DAY_MS = 86_400_000;
/** The longest range `occurrencesByChannels` accepts in one call. */
const WINDOW_DAYS = 62;

/**
 * One channel's slots for a horizon of any length. Inner borders sit on UTC midnight: the schedule
 * walks UTC dates, so a border inside a day could lose the local slots right before it.
 */
export async function readAutopilotOccurrences(
  schedule: Pick<TelegramPublicationSchedulesService, 'occurrencesByChannels'>,
  userId: string,
  channelId: string,
  from: number,
  to: number,
) {
  const slots: TelegramPublicationSlotOccurrence[] = [];
  for (let start = from; start < to; ) {
    const end = Math.min(
      (Math.floor(start / DAY_MS) + WINDOW_DAYS) * DAY_MS,
      to,
    );
    const window = await schedule.occurrencesByChannels(userId, {
      channelIds: channelId,
      from: new Date(start).toISOString(),
      to: new Date(end).toISOString(),
    });
    slots.push(...(window[channelId] ?? []));
    start = end;
  }
  return slots;
}
