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

/** Everyone who applied through the link: still pending plus already admitted.
 * The pending counter alone drops as requests are approved. */
export function totalApplications(pending: number | null, joined: number | null): number | null {
  return valid(pending) && valid(joined) ? pending + joined : null;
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

/** Dashboard "bot request conversion" = requests / views over campaigns in a period.
 * Same step as `viewsToRequests` of the funnel. A campaign counts only when both
 * numbers are known, so the numerator never includes requests whose views are missing.
 * `conversion` is null (no data) when nothing is measured or views sum to zero. */
export function aggregateRequestConversion(
  rows: Array<{ views: number | null; requests: number | null }>,
): { views: number | null; requests: number | null; conversion: number | null } {
  let views = 0;
  let requests = 0;
  let measured = 0;
  for (const row of rows) {
    if (!valid(row.views) || !valid(row.requests)) continue;
    views += Math.max(0, row.views);
    requests += Math.max(0, row.requests);
    measured += 1;
  }
  if (!measured) return { views: null, requests: null, conversion: null };
  return { views, requests, conversion: ratio(requests, views) };
}
