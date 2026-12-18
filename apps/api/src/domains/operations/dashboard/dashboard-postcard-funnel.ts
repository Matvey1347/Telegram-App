import type { DashboardPostcardFunnel } from '@telegram-system/shared';

type Input = {
  startSubscribers: number | null;
  endSubscribers: number | null;
  vpJoined: number | null;
  vpLeft: number | null;
  vpRequests: number | null;
  vpViews: number | null;
};

const ratio = (part: number | null, whole: number | null) =>
  part == null || !whole || whole <= 0 ? null : Math.max(0, part) / whole;

/**
 * Split a channel's subscriber change into what mutual promotion (VP) brought
 * and kept versus the natural drift, and build the views → requests → kept
 * funnel. Missing inputs stay null: no guessing.
 */
export function postcardVpFunnel(input: Input): DashboardPostcardFunnel {
  const { startSubscribers, endSubscribers, vpJoined, vpLeft } = input;
  const change =
    startSubscribers == null || endSubscribers == null
      ? null
      : endSubscribers - startSubscribers;
  const vpRemaining =
    vpJoined == null || vpLeft == null ? null : vpJoined - vpLeft;
  return {
    change,
    vpRemaining,
    // Natural change = total change without subscribers VP brought and kept.
    // VP joiners who left are already excluded from vpRemaining, so their
    // departures never count as natural ones.
    naturalChange:
      change == null || vpRemaining == null ? null : change - vpRemaining,
    viewsToRequests: ratio(input.vpRequests, input.vpViews),
    requestsToRemaining: ratio(vpRemaining, input.vpRequests),
    viewsToRemaining: ratio(vpRemaining, input.vpViews),
    vpLeftShare: ratio(vpLeft, vpJoined),
  };
}
