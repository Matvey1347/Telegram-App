const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/** Automatic checks of an uncertain send end this long after it started. */
const UNKNOWN_CHECK_HORIZON_MS = 24 * HOUR_MS;

export const UNKNOWN_CHECKS_STOPPED_MESSAGE =
  'Telegram outcome is still unknown after 24 hours; automatic checks stopped. Check the channel, then verify the post manually';

/**
 * Next remote check of an uncertain send, by its age: every 5 minutes for half
 * an hour, hourly up to 4 hours, then every 4 hours. Null ends the checks.
 */
export function nextUnknownCheckAt(since: Date, now = new Date()) {
  const age = now.getTime() - since.getTime();
  if (age >= UNKNOWN_CHECK_HORIZON_MS) return null;
  const interval =
    age < 30 * MINUTE_MS
      ? 5 * MINUTE_MS
      : age < 4 * HOUR_MS
        ? HOUR_MS
        : 4 * HOUR_MS;
  return new Date(
    Math.min(
      now.getTime() + interval,
      since.getTime() + UNKNOWN_CHECK_HORIZON_MS,
    ),
  );
}
