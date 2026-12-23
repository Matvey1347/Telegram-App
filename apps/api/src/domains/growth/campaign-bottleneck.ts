/** Funnel bottleneck: views -> requests -> subscribers -> retained (7d).
 * Pure algorithm; an LLM may only explain the result, never compute it.
 * Thresholds reuse CREATIVE_PERFORMANCE_THRESHOLDS; retention thresholds are added here. */
import { buildCampaignFunnel, type CampaignFunnelInput } from './campaign-funnel';
import { CREATIVE_PERFORMANCE_THRESHOLDS as T } from './creative-performance';

export type FunnelStep = 'views_to_requests' | 'requests_to_subscribers' | 'subscribers_to_retained';

export const BOTTLENECK_THRESHOLDS = {
  goodRetention7d: 0.8,
  badRetention7d: 0.5,
} as const;

export type BottleneckInput = CampaignFunnelInput & {
  /** Share of joined subscribers still in the channel after 7 days; null when unknown. */
  retention7d: number | null;
};

export type BottleneckStepResult = {
  step: FunnelStep;
  rate: number | null;
  good: number;
  bad: number;
  /** rate / good; below 1 means under target. null when the rate is unknown. */
  score: number | null;
};

export type BottleneckResult = {
  /** The step that loses most against its target, or null when none is under target. */
  bottleneck: FunnelStep | null;
  status: 'ok' | 'bottleneck' | 'insufficient_data';
  steps: BottleneckStepResult[];
};

/** AdCampaign.retention7d is stored as a percent (0-100); funnel rates are shares. */
export const retentionShare = (percent: unknown) => (percent == null ? null : Number(percent) / 100);

export function detectFunnelBottleneck(
  input: BottleneckInput,
  /** Invite links have no views of their own (views are counted per post). */
  { withoutViews = false } = {},
): BottleneckResult {
  const f = buildCampaignFunnel(input);
  const defs: Array<[FunnelStep, number | null, number, number]> = [
    ['views_to_requests', f.viewsToRequests, T.goodViewsToRequests, T.badViewsToRequests],
    ['requests_to_subscribers', f.requestsToSubscribers, T.goodRequestsToSubscribers, T.badRequestsToSubscribers],
    ['subscribers_to_retained', input.retention7d, BOTTLENECK_THRESHOLDS.goodRetention7d, BOTTLENECK_THRESHOLDS.badRetention7d],
  ];
  const steps = defs
    .filter(([step]) => !withoutViews || step !== 'views_to_requests')
    .map(([step, rate, good, bad]) => ({
      step, rate, good, bad, score: rate == null ? null : rate / good,
    }));
  if ((!withoutViews && (f.views ?? 0) < T.minViews) || (f.requests ?? 0) < T.minRequests) {
    return { bottleneck: null, status: 'insufficient_data', steps };
  }
  const worst = steps
    .filter((s) => s.score != null && s.score < 1)
    .sort((a, b) => (a.score as number) - (b.score as number))[0];
  return worst
    ? { bottleneck: worst.step, status: 'bottleneck', steps }
    : { bottleneck: null, status: 'ok', steps };
}

/** Sum funnel counts of several campaigns/links of one creative; retention is weighted by subscribers. */
export function aggregateBottleneckInputs(items: BottleneckInput[]): BottleneckInput {
  const sum = (pick: (i: BottleneckInput) => number | null) => {
    const known = items.map(pick).filter((v): v is number => v != null);
    return known.length ? known.reduce((a, b) => a + b, 0) : null;
  };
  let weight = 0;
  let retained = 0;
  for (const i of items) {
    if (i.retention7d == null || !i.subscribers) continue;
    weight += i.subscribers;
    retained += i.retention7d * i.subscribers;
  }
  return {
    cost: sum((i) => i.cost), views: sum((i) => i.views), requests: sum((i) => i.requests),
    subscribers: sum((i) => i.subscribers), retention7d: weight ? retained / weight : null,
  };
}

/** Bottleneck of one creative from every campaign it ran in. */
export function creativeBottleneck(items: BottleneckInput[]): BottleneckResult {
  return detectFunnelBottleneck(aggregateBottleneckInputs(items));
}
