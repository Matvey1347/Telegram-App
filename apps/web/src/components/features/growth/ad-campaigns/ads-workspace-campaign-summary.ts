import type { AdCampaign } from "@/lib/api-types/growth/ad-campaigns";

export function formatMetric(value: unknown, decimals = 0) {
  if (value == null || !Number.isFinite(Number(value))) return "-";
  return Number(value).toLocaleString(undefined, {
    maximumFractionDigits: decimals,
    minimumFractionDigits: decimals,
  });
}

/** Joins a link credits to its campaign: never above its member limit, as the API counts them. */
export function creditedLinkJoins(link: { joinedCount?: number | null; memberLimit?: number | null }) {
  const joined = Number(link.joinedCount ?? 0);
  return link.memberLimit && link.memberLimit > 0 ? Math.min(joined, link.memberLimit) : joined;
}

export function campaignPendingCount(campaign: AdCampaign) {
  const inviteLinkAttributed = (campaign.inviteLinks || []).reduce(
    (sum, link) =>
      sum + creditedLinkJoins(link) + Number(link.requestedCount ?? 0),
    0,
  );
  const inviteLinkJoined = (campaign.inviteLinks || []).reduce(
    (sum, link) => sum + creditedLinkJoins(link),
    0,
  );
  const inviteLinkPending = Math.max(
    0,
    inviteLinkAttributed - inviteLinkJoined,
  );
  if (inviteLinkAttributed > 0) return inviteLinkPending;
  const analyticsPending = Number(campaign.analytics?.requestedCount ?? 0);
  if (analyticsPending > 0) return analyticsPending;
  return 0;
}

export function campaignJoinedCount(campaign: AdCampaign) {
  const inviteLinkJoined = (campaign.inviteLinks || []).reduce(
    (sum, link) => sum + creditedLinkJoins(link),
    0,
  );
  if (inviteLinkJoined > 0) return inviteLinkJoined;
  return Number(campaign.analytics?.joinedCount ?? campaign.joinedCount ?? 0);
}

export function campaignAttributedCount(campaign: AdCampaign) {
  const inviteLinkAttributed = (campaign.inviteLinks || []).reduce(
    (sum, link) =>
      sum + creditedLinkJoins(link) + Number(link.requestedCount ?? 0),
    0,
  );
  if (inviteLinkAttributed > 0) return inviteLinkAttributed;
  const analyticsAttributed = Number(campaign.analytics?.attributedCount ?? 0);
  if (analyticsAttributed > 0) return analyticsAttributed;
  return campaignJoinedCount(campaign) + campaignPendingCount(campaign);
}
