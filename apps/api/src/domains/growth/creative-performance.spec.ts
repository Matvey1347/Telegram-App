import { evaluateCreativePerformance as ev } from './creative-performance';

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
