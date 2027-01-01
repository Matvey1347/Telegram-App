import { sendChecksStopped } from './managed-post-unknown-check';

const now = new Date('2026-12-10T12:00:00.000Z');
const ago = (minutes: number) => new Date(+now - minutes * 60_000);

describe('sendChecksStopped', () => {
  const stopped = (
    startedMinutesAgo: number,
    post: Partial<Parameters<typeof sendChecksStopped>[0]> = {},
  ) =>
    sendChecksStopped(
      {
        status: 'FAILED',
        scheduledAt: null,
        deliveryClaimOwner: null,
        deliveryNextAttemptAt: null,
        mutualPromotionDelivery: null,
        nativeRecovery: null,
        sendOperations: [
          {
            status: 'STARTED',
            startedAt: ago(startedMinutesAgo),
            createdAt: ago(startedMinutesAgo),
          },
        ],
        ...post,
      },
      now,
    );

  it('leaves time for a send that may still be on its way', () => {
    expect(stopped(14)).toBe(false);
    expect(stopped(15)).toBe(true);
  });

  it('waits for the checks of a folder VP, which has no next attempt of its own', () => {
    const folder = {
      scheduledAt: ago(60),
      mutualPromotionDelivery: { stoppedAt: null },
    };
    expect(stopped(60, folder)).toBe(false);
    expect(stopped(25 * 60, folder)).toBe(true);
  });

  it('expects no check of a folder VP post that only a person sends now', () => {
    const byHand = {
      scheduledAt: ago(60),
      deliveryNextAttemptAt: now,
      mutualPromotionDelivery: { stoppedAt: ago(30) },
    };
    expect(stopped(14, byHand)).toBe(false);
    expect(stopped(15, byHand)).toBe(true);
  });

  it('never ends while a check is planned or a claim is held, except for a draft', () => {
    expect(stopped(60, { deliveryNextAttemptAt: now })).toBe(false);
    const planned = { status: 'DRAFT', deliveryNextAttemptAt: now };
    expect(stopped(60, planned)).toBe(true); // nothing checks a draft
    expect(stopped(60, { deliveryClaimOwner: 'owner' })).toBe(false);
  });
});
