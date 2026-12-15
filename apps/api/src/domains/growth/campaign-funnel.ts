/** Single definition of campaign/VP funnel formulas: views -> requests -> subscribers.
 * null always means "not computable / data missing", never a silent zero. */
export type CampaignFunnelInput = {
  cost: number | null;
  views: number | null;
  requests: number | null;
  subscribers: number | null;
};

const valid = (v: number | null | undefined): v is number => v != null && Number.isFinite(v);
const ratio = (num: number | null, den: number | null) =>
  valid(num) && valid(den) && den > 0 ? num / den : null;

/** "Subscriber who remained after admitting requests": the admission-analytics
 * active estimate when known, otherwise the joined count; never negative. */
export function retainedAfterAdmission(input: {
  estimatedActive: number | null | undefined;
  joined: number | null | undefined;
}): number | null {
  const value = valid(input.estimatedActive) ? input.estimatedActive : valid(input.joined) ? input.joined : null;
  return value == null ? null : Math.max(0, value);
}

export function buildCampaignFunnel(input: CampaignFunnelInput) {
  const { cost, views, requests, subscribers } = input;
  return {
    views, requests, subscribers,
    costPerRequest: valid(cost) && cost > 0 ? ratio(cost, requests) : null,
    costPerSubscriber: valid(cost) && cost > 0 ? ratio(cost, subscribers) : null,
    viewsToRequests: ratio(requests, views),
    requestsToSubscribers: ratio(subscribers, requests),
    viewsToSubscribers: ratio(subscribers, views),
  };
}
