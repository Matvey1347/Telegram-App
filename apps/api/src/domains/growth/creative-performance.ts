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
