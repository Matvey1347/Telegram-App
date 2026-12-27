import { aggregateSummary, campaignSummary } from './ad-hypothesis-summary';

describe('hypothesis subscriber losses', () => {
  it('sums losses only when every campaign has complete counts', () => {
    const campaign = (joinedCount: number, leftCount: number | null, countsUnavailable = false) =>
      campaignSummary({ id: String(joinedCount), currency: 'USD', joinedCount, leftCount, countsUnavailable });
    expect(aggregateSummary([campaign(10, 2), campaign(20, 3)]).totalLeftSubscribers).toBe(5);
    expect(aggregateSummary([campaign(10, 2), campaign(20, null)]).totalLeftSubscribers).toBeNull();
    expect(aggregateSummary([campaign(10, 2, true)]).totalLeftSubscribers).toBeNull();
  });
});
