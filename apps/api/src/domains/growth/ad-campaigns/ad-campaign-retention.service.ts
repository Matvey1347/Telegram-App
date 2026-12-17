import { Injectable, NotFoundException } from '@nestjs/common';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { computeRetention } from './ad-campaign-retention';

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
      select: { id: true, inviteLinks: { select: { id: true } } },
    });
    if (!campaign) throw new NotFoundException('Campaign not found');
    const linkIds = campaign.inviteLinks.map((link) => link.id);
    const members = linkIds.length
      ? await this.prisma.telegramInviteLinkMember.findMany({
          where: { workspaceId, inviteLinkId: { in: linkIds } },
          select: { joinedAt: true, leftAt: true },
        })
      : [];
    return { joined: members.length, retention: computeRetention(members, now) };
  }
}
