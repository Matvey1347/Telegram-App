import type { PrismaService } from '../../../prisma/prisma.service';
import { detectFunnelBottleneck } from '../campaign-bottleneck';
import { retainedAfterAdmission, totalApplications } from '../campaign-funnel';
import { campaignInviteWindowMetrics } from './ad-campaign-invite-window-metrics';
import {
  computeRetention,
  membersInCampaignWindow,
} from './ad-campaign-retention';

type Link = Parameters<typeof campaignInviteWindowMetrics>[0][number] & {
  name?: string | null;
};
type Window = Parameters<typeof campaignInviteWindowMetrics>[1][number] & {
  fromDate: string | null;
  timezone: string;
};
type Campaign = {
  workspaceId: string;
  startedAt?: Date | null;
  placementDate?: Date | null;
  endedAt?: Date | null;
};

/** requests -> subscribers -> retained (7d) for every invite link of a campaign.
 * Views exist only per post, so a link funnel starts at requests. */
export async function campaignLinkFunnels(
  prisma: PrismaService,
  campaign: Campaign,
  links: Link[],
  windows: Window[],
  now = new Date(),
) {
  if (!links.length) return [];
  const rows = await prisma.telegramInviteLinkMember.findMany({
    where: {
      workspaceId: campaign.workspaceId,
      inviteLinkId: { in: links.map((l) => l.id) },
    },
    select: { inviteLinkId: true, joinedAt: true, leftAt: true },
  });
  const members = membersInCampaignWindow(rows, campaign, windows);
  return links.map((link) => {
    const counts = campaignInviteWindowMetrics(
      [link],
      windows,
      campaign.startedAt ?? campaign.placementDate,
    );
    const subscribers = retainedAfterAdmission({
      estimatedActive: null,
      joined: counts.joined,
    });
    const requests = totalApplications(counts.pending, subscribers);
    const retention7d =
      computeRetention(
        members.filter((m) => m.inviteLinkId === link.id),
        now,
      ).find((p) => p.days === 7)?.rate ?? null;
    return {
      inviteLinkId: link.id,
      name: link.name ?? '',
      requests,
      subscribers,
      retention7d,
      bottleneck: detectFunnelBottleneck(
        {
          cost: null,
          views: null,
          requests,
          subscribers,
          retention7d,
        },
        { withoutViews: true },
      ),
    };
  });
}
