import type { Prisma } from '@prisma/client';
import { zonedDateTimeToUtc } from '../../telegram/telegram-ad-sales/domain/timezone';

export function isCalendarDate(value?: string): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/** Date-only inputs are workspace calendar dates, not UTC days.
 * Explicit instants retain their exact inclusive interval bounds.
 */
export function transactionDateFilter<
  M extends 'Transaction' | 'Transfer' = 'Transaction',
>(
  from: string | undefined,
  to: string | undefined,
  timezone: string,
): Prisma.DateTimeFilter<M> {
  const filter: Prisma.DateTimeFilter<M> = {};
  if (from) {
    filter.gte = isCalendarDate(from)
      ? zonedDateTimeToUtc(from, '00:00', timezone)
      : new Date(from);
  }
  if (to) {
    if (isCalendarDate(to)) {
      const nextCalendarDay = new Date(`${to}T00:00:00Z`);
      nextCalendarDay.setUTCDate(nextCalendarDay.getUTCDate() + 1);
      filter.lt = zonedDateTimeToUtc(
        nextCalendarDay.toISOString().slice(0, 10),
        '00:00',
        timezone,
      );
    } else {
      filter.lte = new Date(to);
    }
  }
  return filter;
}
