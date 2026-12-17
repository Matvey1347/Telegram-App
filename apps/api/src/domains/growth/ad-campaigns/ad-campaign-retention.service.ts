import { Injectable, NotFoundException } from '@nestjs/common';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { zonedDateTimeToUtc } from '../../telegram/telegram-ad-sales/domain/timezone';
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
    // A link's history belongs to this campaign only inside its window: from the
    // later of the campaign start and the link's fromDate, until the campaign end.
    const start = campaign.startedAt ?? campaign.placementDate;
    const fromByLink = new Map(
      campaign.inviteLinkWindows.map((w) => [
        w.inviteLinkId,
        w.fromDate ? zonedDateTimeToUtc(w.fromDate, '00:00', w.timezone) : null,
      ]),
    );
    const rows = campaign.inviteLinks.length
      ? await this.prisma.telegramInviteLinkMember.findMany({
          where: { workspaceId, inviteLinkId: { in: campaign.inviteLinks.map((l) => l.id) } },
          select: { inviteLinkId: true, joinedAt: true, leftAt: true },
        })
      : [];
    const members = rows.filter((row) => {
      const from = fromByLink.get(row.inviteLinkId);
      const lower = from && start ? (from > start ? from : start) : (from ?? start);
      if (lower && row.joinedAt < lower) return false;
      return !campaign.endedAt || row.joinedAt <= campaign.endedAt;
    });
    return { joined: members.length, retention: computeRetention(members, now) };
  }
}
