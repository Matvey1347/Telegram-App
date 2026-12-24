import { aggregateBottleneckInputs, creativeBottleneck, detectFunnelBottleneck } from './campaign-bottleneck';

const base = { cost: 100, views: 10000, requests: 300, subscribers: 240, retention7d: 0.9 };

describe('funnel bottleneck', () => {
  it('reports ok when every step meets its target', () => {
    expect(detectFunnelBottleneck(base)).toMatchObject({ status: 'ok', bottleneck: null });
  });

  it('names the step with the largest shortfall', () => {
    expect(detectFunnelBottleneck({ ...base, requests: 20 }).bottleneck).toBe('views_to_requests');
    expect(detectFunnelBottleneck({ ...base, subscribers: 30 }).bottleneck).toBe('requests_to_subscribers');
    expect(detectFunnelBottleneck({ ...base, retention7d: 0.3 }).bottleneck).toBe('subscribers_to_retained');
  });

  it('picks the lowest score when several steps lose', () => {
    const r = detectFunnelBottleneck({ ...base, subscribers: 120, retention7d: 0.2 });
    expect(r.bottleneck).toBe('subscribers_to_retained');
    expect(r.status).toBe('bottleneck');
  });

  it('does not judge small samples or missing retention', () => {
    expect(detectFunnelBottleneck({ ...base, views: 500 }).status).toBe('insufficient_data');
    const r = detectFunnelBottleneck({ ...base, retention7d: null });
    expect(r.status).toBe('ok');
    expect(r.steps[2].score).toBeNull();
  });

  it('aggregates links of a creative with subscriber-weighted retention', () => {
    const agg = aggregateBottleneckInputs([
      { cost: 10, views: 1000, requests: 10, subscribers: 10, retention7d: 1 },
      { cost: 30, views: 3000, requests: 30, subscribers: 30, retention7d: 0.6 },
    ]);
    expect(agg).toMatchObject({ cost: 40, views: 4000, requests: 40, subscribers: 40 });
    expect(agg.retention7d).toBeCloseTo(0.7);
  });

  it('finds the bottleneck of a creative across its campaigns', () => {
    expect(creativeBottleneck([]).status).toBe('insufficient_data');
    const r = creativeBottleneck([
      { ...base, views: 5000, requests: 10, subscribers: 8 },
      { ...base, views: 5000, requests: 10, subscribers: 8 },
    ]);
    expect(r.bottleneck).toBe('views_to_requests');
  });
});
