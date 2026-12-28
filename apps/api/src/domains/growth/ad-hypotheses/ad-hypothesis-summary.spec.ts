import { aggregateSummary, campaignSummary } from './ad-hypothesis-summary';

describe('hypothesis subscriber losses', () => {
  it('sums losses only when every campaign has complete counts', () => {
    const campaign = (joinedCount: number, leftCount: number | null, countsUnavailable = false) =>
      campaignSummary({ id: String(joinedCount), currency: 'USD', joinedCount, leftCount, countsUnavailable });
    expect(aggregateSummary([campaign(10, 2), campaign(20, 3)]).totalLeftSubscribers).toBe(5);
    expect(aggregateSummary([campaign(10, 2), campaign(20, null)]).totalLeftSubscribers).toBeNull();
    expect(aggregateSummary([campaign(10, 2, true)]).totalLeftSubscribers).toBeNull();
  });
  it('reports the observed membership cohort without inventing missing campaigns', () => {
    const observed = campaignSummary({ id: 'a', currency: 'USD', joinedCount: 80,
      membershipObservation: { joined: 10, left: 2 } });
    const unavailable = campaignSummary({ id: 'b', currency: 'USD', joinedCount: 50 });
    expect(aggregateSummary([observed, unavailable])).toMatchObject({
      observedMembershipJoined: 10, observedMembershipLeft: 2, membershipIncomplete: true,
    });
    expect(aggregateSummary([unavailable])).toMatchObject({
      observedMembershipJoined: null, observedMembershipLeft: null, membershipIncomplete: true,
    });
  });

});
