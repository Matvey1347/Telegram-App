/** Single place for the creative "good / bad / not enough data" verdict.
 * Reused by the creatives list, the campaign tile and later content automation.
 * Thresholds are documented in docs/growth/CREATIVE_PERFORMANCE.md. */
import { buildCampaignFunnel } from './campaign-funnel';

export type CreativeVerdict = 'good' | 'bad' | 'insufficient_data';

export const CREATIVE_PERFORMANCE_THRESHOLDS = {
  /** Minimum views before any verdict; below it the sample is too small. */
  minViews: 1000,
  /** Minimum requests before any verdict. */
  minRequests: 20,
  /** views -> requests conversion: >= good, < bad. */
  goodViewsToRequests: 0.02,
  badViewsToRequests: 0.005,
  /** requests -> remaining subscribers: >= good, < bad. */
  goodRequestsToSubscribers: 0.6,
  badRequestsToSubscribers: 0.3,
  /** Cost per subscriber relative to the channel/workspace benchmark. */
  goodCostRatio: 0.8,
  badCostRatio: 1.25,
} as const;

export type CreativePerformanceInput = {
  cost: number | null;
  views: number | null;
  requests: number | null;
  subscribers: number | null;
  /** Benchmark cost per subscriber (e.g. channel average); optional. */
  benchmarkCostPerSubscriber?: number | null;
};

export function evaluateCreativePerformance(
  input: CreativePerformanceInput,
  t = CREATIVE_PERFORMANCE_THRESHOLDS,
): CreativeVerdict {
  const f = buildCampaignFunnel(input);
  if ((f.views ?? 0) < t.minViews || (f.requests ?? 0) < t.minRequests) {
    return 'insufficient_data';
  }
  if (f.viewsToRequests == null || f.requestsToSubscribers == null) return 'insufficient_data';
  const bench = input.benchmarkCostPerSubscriber;
  const ratio =
    f.costPerSubscriber != null && bench != null && bench > 0 ? f.costPerSubscriber / bench : null;
  if (
    f.viewsToRequests < t.badViewsToRequests ||
    f.requestsToSubscribers < t.badRequestsToSubscribers ||
    (ratio != null && ratio > t.badCostRatio)
  ) {
    return 'bad';
  }
  if (
    f.viewsToRequests >= t.goodViewsToRequests &&
    f.requestsToSubscribers >= t.goodRequestsToSubscribers &&
    (bench != null && bench > 0 ? ratio != null && ratio <= t.goodCostRatio : true)
  ) {
    return 'good';
  }
  return 'insufficient_data';
}

/** Minimum number of other campaigns needed to trust a cost benchmark. */
export const MIN_BENCHMARK_PEERS = 3;

/** Pooled cost per subscriber of peers; null when too few peers or no subscribers. */
export function benchmarkCostPerSubscriber(
  peers: Array<{ cost: number | null; subscribers: number | null }>,
): number | null {
  const usable = peers.filter(
    (p) => p.cost != null && p.cost > 0 && p.subscribers != null && p.subscribers > 0,
  );
  if (usable.length < MIN_BENCHMARK_PEERS) return null;
  const cost = usable.reduce((s, p) => s + (p.cost as number), 0);
  const subs = usable.reduce((s, p) => s + (p.subscribers as number), 0);
  return cost / subs;
}

type BenchmarkItem = {
  analytics: {
    costAmount: number;
    currency: string;
    funnel: { views: number | null; requests: number | null; subscribers: number | null };
    creativeVerdict: CreativeVerdict;
  };
};

/** Re-evaluates each campaign verdict against the cost benchmark of the other
 * campaigns in the same currency (cost is never compared across currencies). */
export function applyCreativeBenchmarks<T extends BenchmarkItem>(items: T[]): T[] {
  return items.map((item, index) => {
    const a = item.analytics;
    const peers = items
      .filter((_, i) => i !== index && items[i].analytics.currency === a.currency)
      .map((p) => ({ cost: p.analytics.costAmount, subscribers: p.analytics.funnel.subscribers }));
    const peerBenchmark = benchmarkCostPerSubscriber(peers);
    if (peerBenchmark == null) return item;
    const verdict = evaluateCreativePerformance({
      cost: a.costAmount,
      ...a.funnel,
      benchmarkCostPerSubscriber: peerBenchmark,
    });
    return { ...item, analytics: { ...a, creativeVerdict: verdict } };
  });
}

export type CreativeCampaignFunnel = {
  cost: number | null;
  currency: string;
  views: number | null;
  requests: number | null;
  subscribers: number | null;
};

/** Verdict for one creative from every campaign it ran in: the funnel is pooled
 * (sums); any unknown value makes that total unknown, never a silent zero. Cost
 * is only pooled when all campaigns share one currency. */
export function evaluateCreativeFromCampaigns(
  campaigns: CreativeCampaignFunnel[],
  benchmarkCostPerSubscriber?: number | null,
): CreativeVerdict {
  if (campaigns.length === 0) return 'insufficient_data';
  const sum = (pick: (c: CreativeCampaignFunnel) => number | null) =>
    campaigns.some((c) => pick(c) == null)
      ? null
      : campaigns.reduce((s, c) => s + (pick(c) as number), 0);
  const singleCurrency = new Set(campaigns.map((c) => c.currency)).size === 1;
  return evaluateCreativePerformance({
    cost: singleCurrency ? sum((c) => c.cost) : null,
    views: sum((c) => c.views),
    requests: sum((c) => c.requests),
    subscribers: sum((c) => c.subscribers),
    benchmarkCostPerSubscriber: singleCurrency ? benchmarkCostPerSubscriber : null,
  });
}
