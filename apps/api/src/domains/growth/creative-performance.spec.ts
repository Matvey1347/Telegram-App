import {
  applyCreativeBenchmarks,
  benchmarkCostPerSubscriber,
  evaluateCreativeFromCampaigns,
  evaluateCreativePerformance as ev,
} from './creative-performance';

const base = { cost: 100, views: 10000, requests: 300, subscribers: 240 };

describe('evaluateCreativePerformance', () => {
  it('good when conversions pass and cost is under benchmark', () => {
    expect(ev({ ...base, benchmarkCostPerSubscriber: 1 })).toBe('good');
  });
  it('good without benchmark when funnel passes', () => {
    expect(ev(base)).toBe('good');
  });
  it('insufficient data below min views or min requests', () => {
    expect(ev({ ...base, views: 999 })).toBe('insufficient_data');
    expect(ev({ ...base, requests: 19 })).toBe('insufficient_data');
    expect(ev({ cost: null, views: null, requests: null, subscribers: null })).toBe('insufficient_data');
  });
  it('not good when a benchmark exists but cost is unknown', () => {
    expect(ev({ ...base, cost: null, benchmarkCostPerSubscriber: 1 })).toBe('insufficient_data');
  });
  it('bad on low view->request conversion', () => {
    expect(ev({ ...base, requests: 40, subscribers: 30 })).toBe('bad');
  });
  it('bad on poor retention of requests', () => {
    expect(ev({ ...base, subscribers: 60 })).toBe('bad');
  });
  it('bad when cost per subscriber far above benchmark', () => {
    expect(ev({ ...base, benchmarkCostPerSubscriber: 0.3 })).toBe('bad');
  });
  it('middle band is not enough evidence either way', () => {
    expect(ev({ ...base, requests: 100, subscribers: 50 })).toBe('insufficient_data');
  });
  it('threshold edges: exactly min sample counts', () => {
    expect(ev({ cost: 10, views: 1000, requests: 20, subscribers: 14 })).toBe('good');
  });
});

describe('benchmarkCostPerSubscriber', () => {
  const peers = (n: number, cost = 100, subscribers = 100) =>
    Array.from({ length: n }, () => ({ cost, subscribers }));
  it('is null below the minimum peer count', () => {
    expect(benchmarkCostPerSubscriber(peers(2))).toBeNull();
  });
  it('pools cost over subscribers of peers with data', () => {
    expect(benchmarkCostPerSubscriber([...peers(3), { cost: 50, subscribers: null }, { cost: null, subscribers: 9 }])).toBe(1);
  });
  it('is null when peers have no subscribers', () => {
    expect(benchmarkCostPerSubscriber(peers(5, 100, 0))).toBeNull();
  });
});

describe('applyCreativeBenchmarks', () => {
  const item = (cost: number, subscribers: number, currency = 'USD') => ({
    analytics: { costAmount: cost, currency, funnel: { views: 10000, requests: 300, subscribers }, creativeVerdict: 'good' as const },
  });
  it('marks a campaign far costlier than same-currency peers as bad', () => {
    const items = [item(1000, 240), item(100, 240), item(100, 240), item(100, 240)];
    expect(applyCreativeBenchmarks(items).map((i) => i.analytics.creativeVerdict)).toEqual(['bad', 'good', 'good', 'good']);
  });
  it('ignores peers in another currency', () => {
    const items = [item(1000, 240), item(100, 240, 'EUR'), item(100, 240, 'EUR'), item(100, 240, 'EUR')];
    expect(applyCreativeBenchmarks(items)[0].analytics.creativeVerdict).toBe('good');
  });
});

describe('evaluateCreativeFromCampaigns', () => {
  const c = (over = {}) => ({ cost: 100, currency: 'USD', views: 5000, requests: 150, subscribers: 120, ...over });
  it('is insufficient_data without linked campaigns', () => {
    expect(evaluateCreativeFromCampaigns([])).toBe('insufficient_data');
  });
  it('pools the funnel of all campaigns: two small samples together become good', () => {
    expect(ev({ cost: 100, views: 600, requests: 12, subscribers: 10 })).toBe('insufficient_data');
    expect(evaluateCreativeFromCampaigns([c({ views: 600, requests: 12, subscribers: 10 }), c({ views: 600, requests: 12, subscribers: 10 })])).toBe('good');
  });
  it('is bad when the pooled funnel is poor', () => {
    expect(evaluateCreativeFromCampaigns([c({ requests: 20, subscribers: 5 }), c({ requests: 20, subscribers: 5 })])).toBe('bad');
  });
  it('does not guess when a campaign has unknown requests', () => {
    expect(evaluateCreativeFromCampaigns([c(), c({ requests: null })])).toBe('insufficient_data');
  });
  it('drops cost but keeps the funnel verdict across mixed currencies', () => {
    expect(evaluateCreativeFromCampaigns([c(), c({ currency: 'EUR' })], 0.01)).toBe('good');
  });
  it('uses the cost benchmark within a single currency', () => {
    expect(evaluateCreativeFromCampaigns([c(), c()], 0.1)).toBe('bad');
  });
});
