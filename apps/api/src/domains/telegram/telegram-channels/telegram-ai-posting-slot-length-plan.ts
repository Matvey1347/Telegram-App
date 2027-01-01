import { autopilotContentSlots } from './telegram-ai-posting-autopilot-policy';
import { readAutopilotOccurrences } from './telegram-ai-posting-autopilot-occurrences';
import { readSlotLengthOrder, wantedSlotLengths } from './telegram-ai-posting-slot-lengths';
import type { TelegramPublicationSchedulesService } from './telegram-publication-schedules.service';

/** More than a day, so the first and last day of the refill window are ranked whole. */
const WHOLE_DAY_PADDING_MS = 36 * 60 * 60_000;

/** A slot's place in its day comes from the whole day's plan, including slots already past and
 * those just outside the refill window. */
export async function readWantedSlotLengths<Slot extends { scheduledAt: string; timezone: string }>(
  schedule: Pick<TelegramPublicationSchedulesService, 'occurrencesByChannels'>,
  userId: string,
  channelId: string,
  configuration: unknown,
  from: Date,
  through: number,
  dayOf: (slot: Slot) => string,
) {
  const order = readSlotLengthOrder(configuration);
  if (!order.length) return new Map<string, string[]>();
  const occurrences = await readAutopilotOccurrences(
    schedule, userId, channelId, +from - WHOLE_DAY_PADDING_MS, through + WHOLE_DAY_PADDING_MS,
  );
  const slots = autopilotContentSlots(
    occurrences.map((slot) =>
      slot.state === 'PAST' ? { ...slot, state: 'AVAILABLE' as const } : slot),
  );
  return wantedSlotLengths(order, slots as unknown as Slot[], dayOf);
}
