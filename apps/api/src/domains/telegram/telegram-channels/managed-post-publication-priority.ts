import type { Prisma } from '@prisma/client';

/** A publication of the same account within this window goes first. */
export const MANAGED_POST_PUBLICATION_PRIORITY_MS = 5 * 60_000;

/**
 * MTProto posts the application itself is sending or is about to send: one
 * under a live claim, a LOCAL post due around now, or a LOCAL retry due then.
 * Optional work on a publishing account yields to them. Long-overdue and
 * abandoned posts do not count, so it never yields forever; native schedules
 * are sent by Telegram.
 */
export function managedPostPublicationsDue(now: number) {
  const window = {
    gte: new Date(now - MANAGED_POST_PUBLICATION_PRIORITY_MS),
    lte: new Date(now + MANAGED_POST_PUBLICATION_PRIORITY_MS),
  };
  return {
    sourceType: 'MTPROTO',
    OR: [
      {
        status: 'PUBLISHING',
        deliveryClaimExpiresAt: { gt: new Date(now) },
      },
      { status: 'SCHEDULED', scheduleMode: 'LOCAL', scheduledAt: window },
      {
        status: 'FAILED',
        scheduleMode: 'LOCAL',
        deliveryAttemptCount: { gt: 0 },
        deliveryNextAttemptAt: window,
      },
    ],
  } satisfies Prisma.TelegramManagedPostWhereInput;
}
