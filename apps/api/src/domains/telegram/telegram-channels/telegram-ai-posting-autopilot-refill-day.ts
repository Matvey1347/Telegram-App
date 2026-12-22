import type { PrismaService } from '../../../prisma/prisma.service';
import { zonedDateTimeToUtc } from '../telegram-ad-sales/domain/timezone';
import { publicationScheduleLocalDateFormatter } from './telegram-publication-schedule-times';

const REFILL_TIME = '07:00';
const REFILL_TIMEZONE = 'Europe/Kyiv';
const HOUR_MS = 3_600_000;
const localDate = publicationScheduleLocalDateFormatter(REFILL_TIMEZONE);

function refillWindow(now: Date) {
  const today = localDate.format(now);
  const shifted = (days: number) => new Date(Date.parse(today) + days * 24 * HOUR_MS).toISOString().slice(0, 10);
  const at = (day: string) => zonedDateTimeToUtc(day, REFILL_TIME, REFILL_TIMEZONE);
  return at(today) <= now
    ? { day: today, next: at(shifted(1)) }
    : { day: shifted(-1), next: at(today) };
}

/** Local date of the latest 07:00 that has passed. A missed morning stays due until a run completes it. */
export const autopilotRefillDay = (now: Date) => refillWindow(now).day;

/**
 * Persisted wake after a run: its short retry, or the daily refill when that comes first. Counting the
 * daily wake from the start of the run keeps a morning that passed while the run was still working.
 */
export function nextAutopilotRunAt(startedAt: Date, nextCheckHours: number, now = new Date()) {
  const daily = refillWindow(startedAt).next;
  const retry = new Date(+now + nextCheckHours * HOUR_MS);
  return nextCheckHours >= 24 || daily < retry ? daily : retry;
}

/**
 * Whether an automatic charge of this channel still has an unknown outcome. The ledger row is the evidence:
 * it outlives run history and covers charges made before daily refills existed. The lease is exclusive, so a
 * RUNNING row belongs to an interrupted run. RECONCILED, settled and never-sent rows release the refill.
 */
export async function hasUnsettledAutopilotCharge(
  prisma: PrismaService,
  { workspaceId, telegramChannelId }: { workspaceId: string; telegramChannelId: string },
) {
  return Boolean(await prisma.aiOperation.findFirst({
    where: {
      workspaceId,
      status: { in: ['RUNNING', 'UNKNOWN'] },
      mode: 'AUTOMATIC',
      actualCost: null,
      pricingStatus: { notIn: ['NOT_SENT', 'MANUAL'] },
      OR: [
        { aiPostingChannelId: telegramChannelId },
        // Rows written before the channel column existed.
        {
          aiPostingChannelId: null,
          businessObjectId: telegramChannelId,
          category: { startsWith: 'TELEGRAM_POSTING_' },
        },
      ],
    },
    select: { id: true },
  }));
}
