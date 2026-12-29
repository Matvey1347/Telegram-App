import type { AdCampaign, ExchangeRate } from "@/lib/api";
import { creditedLinkJoins } from "./ads-workspace-campaign-summary";
import { campaignMetrics, effectiveCampaignKpiStatus } from "./campaign-performance-metrics";

/** Counters, cost and KPI status of one campaign, shared by the table and the v2 rows. */
export function campaignRowNumbers(campaign: AdCampaign, rates: ExchangeRate[] | undefined) {
  const hasWindows = Boolean(campaign.inviteLinkWindows?.length);
  const inviteLinkJoined = Number(campaign.inviteLinks?.reduce(
      (sum, link) => sum + creditedLinkJoins(link),
      0,
    ) ?? 0,
  );
  const inviteLinkAttributed = Number(campaign.inviteLinks?.reduce(
      (sum, link) =>
        sum +
        creditedLinkJoins(link) +
        Number(link.requestedCount ?? 0),
      0,
    ) ?? 0,
  );
  const joined =
    !hasWindows && inviteLinkJoined > 0
      ? inviteLinkJoined
      : Number(
          campaign.analytics?.joinedCount ?? campaign.joinedCount ?? 0,
        );
  const pending =
    !hasWindows && inviteLinkAttributed > 0
      ? Math.max(0, inviteLinkAttributed - inviteLinkJoined)
      : Number(campaign.analytics?.requestedCount ?? 0);
  const attributed =
    !hasWindows && inviteLinkAttributed > 0
      ? inviteLinkAttributed
      : Number(campaign.analytics?.attributedCount ?? joined + pending);
  const net =
    campaign.analytics?.netGrowth ?? campaign.netGrowthCount ?? joined;
  const left = campaign.analytics?.leftCount ?? campaign.leftCount ?? 0;
  const cost = Number(campaign.price || campaign.costAmount || 0);
  const primaryCost = Number(campaign.priceInPrimaryCurrency ?? 0);
  const costPerJoined = attributed > 0 ? cost / attributed : null;
  const primaryCostPerJoined =
    attributed > 0 ? primaryCost / attributed : null;
  const metrics = campaignMetrics(campaign);
  const kpiStatus = campaign.resultMoney
    ? campaign.resultMoney.kpi?.status ?? "unknown"
    : effectiveCampaignKpiStatus(campaign, costPerJoined, rates);
  // A start date set on a link narrows the numbers: say so, never pass them off as everything the links brought.
  const since = campaign.inviteLinkWindows?.flatMap((window) => (window.fromDate ? [window.fromDate] : [])).sort()[0];
  const shown = campaign.analytics?.attributedCount;
  const narrowed = hasWindows && shown != null && inviteLinkAttributed > shown
    ? { since: since ?? null, linkTotal: inviteLinkAttributed }
    : null;
  return {
    campaign,
    narrowed,
    joined,
    pending,
    attributed,
    net,
    left,
    cost,
    primaryCost,
    costPerJoined,
    primaryCostPerJoined,
    metrics,
    kpiStatus,
  };
}

/** What one subscriber cost, as the v2 design prints it; a dash while there is nobody to divide by. */
export function subscriberPrice(campaign: AdCampaign, costPerJoined: number | null) {
  if (campaign.periodCountsUnavailable) return null;
  return campaign.resultMoney ? campaign.resultMoney.cpa : costPerJoined;
}
