const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/** Automatic checks of an uncertain send end this long after it started. */
const UNKNOWN_CHECK_HORIZON_MS = 24 * HOUR_MS;

export const UNKNOWN_CHECKS_STOPPED_MESSAGE =
  'Telegram outcome is still unknown after 24 hours; automatic checks stopped. Check the channel, then verify the post manually';

/** Statuses of a send (or a native recovery) whose Telegram outcome is unknown. */
export const UNCERTAIN_SEND_STATUSES = ['STARTED', 'UNKNOWN'];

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

/** What `sendChecksStopped` reads of a post. */
export const sendChecksSelect = {
  status: true,
  deliveryClaimOwner: true,
  deliveryNextAttemptAt: true,
  sendOperations: {
    select: { status: true, startedAt: true, createdAt: true },
  },
  nativeRecovery: { select: { status: true } },
} as const;

type UncertainPost = {
  status: string;
  deliveryClaimOwner: string | null;
  deliveryNextAttemptAt: Date | null;
  sendOperations: {
    status: string;
    startedAt: Date | null;
    createdAt: Date;
  }[];
  nativeRecovery: { status: string } | null;
};

/** No automatic check of this uncertain send will run again: a person decides. */
export function sendChecksStopped(post: UncertainPost, now = new Date()) {
  const uncertain = post.sendOperations.filter(({ status }) =>
    UNCERTAIN_SEND_STATUSES.includes(status),
  );
  return (
    uncertain.length > 0 &&
    (post.status === 'FAILED' || post.status === 'DRAFT') &&
    !post.deliveryClaimOwner &&
    !post.deliveryNextAttemptAt &&
    !UNCERTAIN_SEND_STATUSES.includes(post.nativeRecovery?.status ?? '') &&
    uncertain.every(
      ({ startedAt, createdAt }) =>
        !nextUnknownCheckAt(startedAt ?? createdAt, now),
    )
  );
}
