import { channelLocalDateKey, channelLocalTime, zonedDateTimeToUtc } from "@/lib/features/growth/telegram-ad-sales";

/** The cash receipt editor must not silently normalize a nonexistent DST wall time. */
export function resolvePaymentTime(date: string, time: string, timezone: string): Date | null {
  const resolved = zonedDateTimeToUtc(date, time, timezone);
  return Number.isFinite(resolved.getTime()) &&
    channelLocalDateKey(resolved, timezone) === date &&
    channelLocalTime(resolved, timezone) === time
    ? resolved
    : null;
}
