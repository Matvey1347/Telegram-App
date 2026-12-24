import { Injectable, NotFoundException } from '@nestjs/common';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { computeRetention, membersInCampaignWindow } from './ad-campaign-retention';

@Injectable()
export class AdCampaignRetentionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspaces: WorkspaceService,
  ) {}

  async get(userId: string, campaignId: string, now = new Date()) {
    const workspaceId = await this.workspaces.resolveWorkspaceIdForUser(userId);
    const campaign = await this.prisma.adCampaign.findFirst({
      where: { id: campaignId, workspaceId },
      select: {
        id: true,
        startedAt: true,
        placementDate: true,
        endedAt: true,
        inviteLinks: { select: { id: true } },
        inviteLinkWindows: { select: { inviteLinkId: true, fromDate: true, timezone: true } },
      },
    });
    if (!campaign) throw new NotFoundException('Campaign not found');
    const rows = campaign.inviteLinks.length
      ? await this.prisma.telegramInviteLinkMember.findMany({
          where: { workspaceId, inviteLinkId: { in: campaign.inviteLinks.map((l) => l.id) } },
          select: { inviteLinkId: true, joinedAt: true, leftAt: true },
        })
      : [];
    const members = membersInCampaignWindow(rows, campaign, campaign.inviteLinkWindows);
    return { joined: members.length, retention: computeRetention(members, now) };
  }
}
