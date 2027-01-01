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

/** A send nobody will check again has surely ended this long after it started. */
const UNCHECKED_SEND_SETTLES_MS = 15 * MINUTE_MS;

/** What `sendChecksStopped` reads of a post. */
export const sendChecksSelect = {
  status: true,
  scheduledAt: true,
  mutualPromotionDelivery: { select: { stoppedAt: true } },
  deliveryClaimOwner: true,
  deliveryNextAttemptAt: true,
  sendOperations: {
    select: { status: true, startedAt: true, createdAt: true },
  },
  nativeRecovery: { select: { status: true } },
} as const;

type UncertainPost = {
  status: string;
  scheduledAt: Date | null;
  mutualPromotionDelivery: { stoppedAt: Date | null } | null;
  deliveryClaimOwner: string | null;
  deliveryNextAttemptAt: Date | null;
  sendOperations: {
    status: string;
    startedAt: Date | null;
    createdAt: Date;
  }[];
  nativeRecovery: { status: string } | null;
};

/** A send of this post has no answer from Telegram yet. */
export const sendUnconfirmed = (
  post: Pick<UncertainPost, 'sendOperations' | 'nativeRecovery'>,
) =>
  [...post.sendOperations, post.nativeRecovery].some(
    (send) => send && UNCERTAIN_SEND_STATUSES.includes(send.status),
  );

/**
 * No automatic check of this uncertain send will run again: a person decides.
 * Without a next attempt only a folder VP still re-checks its due posts; a post
 * that was published by hand, or is a draft now, was never going to be checked.
 */
export function sendChecksStopped(post: UncertainPost, now = new Date()) {
  const uncertain = post.sendOperations.filter(({ status }) =>
    UNCERTAIN_SEND_STATUSES.includes(status),
  );
  const delivery = post.mutualPromotionDelivery;
  const folderChecks = delivery && !delivery.stoppedAt && post.scheduledAt;
  // A next attempt left on a draft or on a stopped folder delivery never comes.
  const planned =
    post.deliveryNextAttemptAt &&
    post.status !== 'DRAFT' &&
    !delivery?.stoppedAt;
  return (
    uncertain.length > 0 &&
    (post.status === 'FAILED' || post.status === 'DRAFT') &&
    !post.deliveryClaimOwner &&
    !planned &&
    !UNCERTAIN_SEND_STATUSES.includes(post.nativeRecovery?.status ?? '') &&
    uncertain.every(({ startedAt, createdAt }) => {
      const since = startedAt ?? createdAt;
      return folderChecks
        ? !nextUnknownCheckAt(since, now)
        : now.getTime() - since.getTime() >= UNCHECKED_SEND_SETTLES_MS;
    })
  );
}
