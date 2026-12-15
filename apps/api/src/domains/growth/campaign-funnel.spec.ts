import { buildCampaignFunnel, retainedAfterAdmission } from './campaign-funnel';

describe('campaign funnel formulas', () => {
  it('computes costs and conversions on full data', () => {
    const f = buildCampaignFunnel({ cost: 100, views: 1000, requests: 50, subscribers: 40 });
    expect(f.costPerRequest).toBe(2);
    expect(f.costPerSubscriber).toBe(2.5);
    expect(f.viewsToRequests).toBeCloseTo(0.05);
    expect(f.requestsToSubscribers).toBeCloseTo(0.8);
    expect(f.viewsToSubscribers).toBeCloseTo(0.04);
  });

  it('returns null costs and conversions for zero requests', () => {
    const f = buildCampaignFunnel({ cost: 100, views: 10, requests: 0, subscribers: 0 });
    expect(f.costPerRequest).toBeNull();
    expect(f.costPerSubscriber).toBeNull();
    expect(f.requestsToSubscribers).toBeNull();
    expect(f.viewsToRequests).toBe(0);
  });

  it('keeps zero subscribers distinct from missing data', () => {
    expect(buildCampaignFunnel({ cost: 10, views: 100, requests: 5, subscribers: 0 }).requestsToSubscribers).toBe(0);
    const missing = buildCampaignFunnel({ cost: 10, views: null, requests: 5, subscribers: null });
    expect(missing.costPerSubscriber).toBeNull();
    expect(missing.requestsToSubscribers).toBeNull();
    expect(missing.viewsToRequests).toBeNull();
    expect(missing.costPerRequest).toBe(2);
  });

  it('has no costs when cost is unknown or zero views', () => {
    expect(buildCampaignFunnel({ cost: null, views: 0, requests: 5, subscribers: 5 }).costPerRequest).toBeNull();
    expect(buildCampaignFunnel({ cost: 10, views: 0, requests: 5, subscribers: 5 }).viewsToRequests).toBeNull();
  });

  it('defines the retained subscriber once: admission estimate, else joined, capped by requests+joined', () => {
    expect(retainedAfterAdmission({ estimatedActive: 30, joined: 50 })).toBe(30);
    expect(retainedAfterAdmission({ estimatedActive: null, joined: 50 })).toBe(50);
    expect(retainedAfterAdmission({ estimatedActive: null, joined: null })).toBeNull();
    expect(retainedAfterAdmission({ estimatedActive: -3, joined: 5 })).toBe(0);
  });
});
