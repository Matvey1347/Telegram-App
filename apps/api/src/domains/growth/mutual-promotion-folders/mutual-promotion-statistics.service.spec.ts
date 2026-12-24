import { MutualPromotionStatisticsService } from './mutual-promotion-statistics.service';

describe('MutualPromotionStatisticsService', () => {
  const service = new MutualPromotionStatisticsService();

  it('calculates folder-scoped subscriber price and estimated churn', () => {
    const stats = service.participant({
      role: 'PUBLISHER',
      subscribersAtStart: 100,
      subscribersAtEnd: 106,
      inviteJoinedAtStart: 20,
      inviteJoinedAtEnd: 30,
      inviteRequestedAtStart: 0,
      inviteRequestedAtEnd: 0,
      currentInviteJoinedCount: 34,
      currentInviteRequestedCount: 6,
      baselineCapturedAt: new Date(),
      finalCapturedAt: new Date(),
      expense: {
        id: 'transaction-1',
        accountId: 'account-1',
        amount: 40,
        currency: 'USD',
        amountInPrimaryCurrency: 40,
        account: { name: 'Main' },
      },
    });

    expect(stats).toEqual({
      inviteLinkTotalCount: 40,
      currentJoinedCount: 34,
      currentRequestedCount: 6,
      peakRequestedCount: 6,
      joinedCount: 10,
      requestedCount: 0,
      acquiredCount: 10,
      unsubscribedCount: 4,
      unsubscribedIsEstimate: true,
      audienceDelta: 6,
      retainedCount: 6,
      subscriberPrice: 4,
      retainedSubscriberPrice: 40 / 6,
      requestPrice: 4,
      funnel: expect.objectContaining({
        requests: 10,
        subscribers: 6,
        costPerRequest: 4,
        costPerSubscriber: 40 / 6,
        requestsToSubscribers: 0.6,
      }),
      currency: 'USD',
      dataQuality: 'CACHED_BOUNDARIES',
    });
  });

  it('counts approved and pending applications together so the request share stays within 100%', () => {
    const stats = service.participant({
      role: 'PUBLISHER',
      subscribersAtStart: 100,
      subscribersAtEnd: 104,
      inviteJoinedAtStart: 0,
      inviteJoinedAtEnd: 3,
      inviteRequestedAtStart: 0,
      inviteRequestedAtEnd: 2,
      currentInviteJoinedCount: 3,
      currentInviteRequestedCount: 2,
      baselineCapturedAt: new Date(),
      finalCapturedAt: new Date(),
      expense: {
        id: 'transaction-2',
        accountId: 'account-1',
        amount: 50,
        currency: 'USD',
        amountInPrimaryCurrency: 50,
        account: { name: 'Main' },
      },
    });

    expect(stats.funnel.requests).toBe(5);
    expect(stats.requestPrice).toBe(10);
    expect(stats.funnel.requestsToSubscribers).toBeCloseTo(0.8);
  });

  it('does not count approvals as new applications when pending drops and joined rises', () => {
    const stats = service.participant({
      role: 'PUBLISHER',
      subscribersAtStart: 100,
      subscribersAtEnd: 103,
      inviteJoinedAtStart: 0,
      inviteJoinedAtEnd: 3,
      inviteRequestedAtStart: 3,
      inviteRequestedAtEnd: 0,
      currentInviteJoinedCount: 3,
      currentInviteRequestedCount: 0,
      baselineCapturedAt: new Date(),
      finalCapturedAt: new Date(),
      expense: null,
    });

    expect(stats.funnel.requests).toBe(0);
    expect(stats.funnel.requestsToSubscribers).toBeNull();
  });

  it('keeps requested totals unknown when the pending boundary was never captured', () => {
    expect(
      service.participant({
        role: 'PAID',
        subscribersAtStart: null,
        subscribersAtEnd: null,
        inviteJoinedAtStart: 2,
        inviteJoinedAtEnd: 4,
        inviteRequestedAtStart: null,
        inviteRequestedAtEnd: null,
        baselineCapturedAt: new Date(),
        finalCapturedAt: new Date(),
        expense: null,
      }),
    ).toMatchObject({
      joinedCount: 2,
      requestedCount: null,
      acquiredCount: null,
      dataQuality: 'INCOMPLETE',
    });
  });

  it('keeps price null when no subscribers joined', () => {
    const stats = service.participant({
      role: 'PUBLISHER',
      subscribersAtStart: 100,
      subscribersAtEnd: 98,
      inviteJoinedAtStart: 20,
      inviteJoinedAtEnd: 20,
      inviteRequestedAtStart: 0,
      inviteRequestedAtEnd: 0,
      baselineCapturedAt: new Date(),
      finalCapturedAt: null,
      expense: {
        id: 'transaction-1',
        accountId: 'account-1',
        amount: 40,
        currency: 'USD',
        amountInPrimaryCurrency: 40,
        account: { name: 'Main' },
      },
    });

    expect(stats.subscriberPrice).toBeNull();
    expect(stats.retainedCount).toBe(0);
    expect(stats.retainedSubscriberPrice).toBeNull();
    expect(stats.dataQuality).toBe('INCOMPLETE');
  });

  it('uses only invite-link arrivals for a paid channel', () => {
    const stats = service.participant({
      role: 'PAID',
      subscribersAtStart: 100,
      subscribersAtEnd: 80,
      inviteJoinedAtStart: 20,
      inviteJoinedAtEnd: 30,
      inviteRequestedAtStart: 0,
      inviteRequestedAtEnd: 0,
      baselineCapturedAt: new Date(),
      finalCapturedAt: new Date(),
      expense: {
        id: 'transaction-1',
        accountId: 'account-1',
        amount: 40,
        currency: 'USD',
        amountInPrimaryCurrency: 40,
        account: { name: 'Main' },
      },
    });

    expect(stats).toMatchObject({
      joinedCount: 10,
      unsubscribedCount: null,
      unsubscribedIsEstimate: false,
      audienceDelta: null,
      retainedCount: null,
      subscriberPrice: 4,
      retainedSubscriberPrice: null,
    });
  });

  it('shows the current invite-link increase while a folder is active', () => {
    const stats = service.participant(
      {
        role: 'PUBLISHER',
        subscribersAtStart: 884,
        subscribersAtEnd: null,
        inviteJoinedAtStart: 20,
        inviteJoinedAtEnd: null,
        inviteRequestedAtStart: 0,
        inviteRequestedAtEnd: null,
        baselineCapturedAt: new Date('2026-09-09T21:59:27.650Z'),
        finalCapturedAt: null,
        currentSubscribersCount: 890,
        currentInviteJoinedCount: 29,
        currentInviteRequestedCount: 0,
        expense: null,
      },
      { useCurrentCounters: true },
    );

    expect(stats).toMatchObject({
      inviteLinkTotalCount: 29,
      joinedCount: 9,
      audienceDelta: 6,
      retainedCount: 6,
      unsubscribedCount: 3,
      dataQuality: 'CURRENT_COUNTERS',
    });
  });

  it('caps retained subscribers between zero and invite-link arrivals', () => {
    const negative = service.participant({
      role: 'PUBLISHER',
      subscribersAtStart: 100,
      subscribersAtEnd: 90,
      inviteJoinedAtStart: 20,
      inviteJoinedAtEnd: 30,
      inviteRequestedAtStart: 0,
      inviteRequestedAtEnd: 0,
      baselineCapturedAt: new Date(),
      finalCapturedAt: new Date(),
      expense: null,
    });
    const organicGrowth = service.participant({
      role: 'PUBLISHER',
      subscribersAtStart: 100,
      subscribersAtEnd: 130,
      inviteJoinedAtStart: 20,
      inviteJoinedAtEnd: 30,
      inviteRequestedAtStart: 0,
      inviteRequestedAtEnd: 0,
      baselineCapturedAt: new Date(),
      finalCapturedAt: new Date(),
      expense: null,
    });

    expect(negative.retainedCount).toBe(0);
    expect(organicGrowth.retainedCount).toBe(10);
  });
});
