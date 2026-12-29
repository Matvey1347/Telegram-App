import { buildCampaignFunnel, retainedAfterAdmission, totalApplications } from '../campaign-funnel';
import { detectFunnelBottleneck, retentionShare } from '../campaign-bottleneck';
import { evaluateCreativePerformance } from '../creative-performance';
import { PrismaService } from '../../../prisma/prisma.service';
import { campaignBotRequestShares, withoutBotLinks } from './bot-request-share';
import { campaignInviteWindowMetrics } from './ad-campaign-invite-window-metrics';
import { loadEffectiveWindowIds } from './ad-campaign-effective-windows';
import { campaignLinkFunnels } from './ad-campaign-link-funnels';

export async function campaignDetailMetrics(prisma: PrismaService, campaign: any) {
  const attachedLinks: Array<{ id: string }> = Array.isArray(campaign.inviteLinks) ? campaign.inviteLinks : campaign.id
    ? await prisma.telegramInviteLink.findMany({ where: { workspaceId: campaign.workspaceId, adCampaignId: campaign.id }, select: { id: true, name: true, joinedCount: true, memberLimit: true, requestedCount: true, joinedObservedAt: true, requestedObservedAt: true, joinedObserved: true, requestedObserved: true, lastSyncedAt: true } }) : [];
  const bot = campaign.id ? await campaignBotRequestShares(prisma, campaign.workspaceId, [campaign.id]) : null;
  const links: any[] = withoutBotLinks(attachedLinks, bot?.botLinkIds);
  const stored = campaign.id ? await prisma.adCampaignInviteLinkWindow.findMany({ where: { adCampaignId: campaign.id, inviteLink: { adCampaignId: campaign.id } }, select: { id: true, inviteLinkId: true, fromDate: true, currentRequests: true, peakPendingCount: true, timezone: true, joinedCount: true, pendingCount: true } }) : [];
  const effective = await loadEffectiveWindowIds(prisma, stored.length ? [campaign.id] : []);
  const windows = stored.filter((window) => effective.has(window.id));
  const counts = campaignInviteWindowMetrics(links, windows, campaign.startedAt ?? campaign.placementDate);
  // Stored campaign counters are a fallback for ads without links, not for an ad whose only link is the bot link.
  const joinedCount = attachedLinks.length ? counts.joined : Number(campaign.joinedCount ?? 0);
  const botShare = bot?.shares.get(campaign.id) ?? 0;
  const ownRequested = attachedLinks.length ? counts.pending : Number(campaign.requestedCount ?? 0);
  const requestedCount = ownRequested == null ? null : ownRequested + botShare;
  const attributedCount = joinedCount == null || requestedCount == null ? null : joinedCount + requestedCount;
  const costAmount = Number(campaign.price || 0);
  const linkFunnels = await campaignLinkFunnels(prisma, campaign, links, windows);
  // Bot requests have no invite link; without their own row the rows would not add up to the panel.
  if (linkFunnels.length && botShare > 0) {
    linkFunnels.push({ inviteLinkId: 'bot-share', name: 'Bot requests (reach share)', requests: botShare, subscribers: null, retention7d: null,
      bottleneck: detectFunnelBottleneck({ cost: null, views: null, requests: botShare, subscribers: null, retention7d: null }, { withoutViews: true }) });
  }
  const subscribers = retainedAfterAdmission({ estimatedActive: null, joined: joinedCount });
  const funnelInput = { cost: costAmount, views: campaign.sourcePostViews ?? null, requests: totalApplications(requestedCount, subscribers), subscribers };
  return {
    hasInviteWindows: windows.length > 0,
    analytics: { joinedCount, requestedCount, attributedCount, leftCount: null, netGrowth: null, costAmount, currency: campaign.currency,
      costPerJoinedSubscriber: attributedCount && attributedCount > 0 ? costAmount / attributedCount : null,
      costPerNetSubscriber: null,
      funnel: buildCampaignFunnel(funnelInput),
      creativeVerdict: evaluateCreativePerformance(funnelInput),
      bottleneck: detectFunnelBottleneck({ ...funnelInput, retention7d: retentionShare(campaign.retention7d) }),
      linkFunnels,
      attributionSource: 'mtproto_invite_link_usage', periodCountsUnavailable: counts.joined == null || counts.pending == null },
  };
}
