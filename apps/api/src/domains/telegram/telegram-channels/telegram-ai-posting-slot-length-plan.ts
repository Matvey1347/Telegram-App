import { autopilotContentSlots } from './telegram-ai-posting-autopilot-policy';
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
  now: Date,
  through: number,
  dayOf: (slot: Slot) => string,
) {
  const order = readSlotLengthOrder(configuration);
  if (!order.length) return new Map<string, string[]>();
  const occurrences = await schedule.occurrencesByChannels(userId, {
    channelIds: channelId,
    from: new Date(+now - WHOLE_DAY_PADDING_MS).toISOString(),
    to: new Date(through + WHOLE_DAY_PADDING_MS).toISOString(),
  });
  const slots = autopilotContentSlots(
    (occurrences[channelId] ?? []).map((slot) =>
      slot.state === 'PAST' ? { ...slot, state: 'AVAILABLE' as const } : slot),
  );
  return wantedSlotLengths(order, slots as unknown as Slot[], dayOf);
}
