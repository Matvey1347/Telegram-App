import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { creditedJoins } from '../../../common/analytics/invite-link-metrics';
import { ensureDefaultCampaignInviteWindows } from '../../growth/ad-campaigns/ad-campaign-invite-window-sync';
import { rememberLinkOwners } from '../../growth/ad-campaigns/ad-campaign-effective-windows';
import { PrismaService } from '../../../prisma/prisma.service';
import { AttachCampaignDto } from './dto';
import { TelegramChannelsSupportService } from './telegram-channels-support.service';
import { TelegramInvitePersistenceService } from './telegram-invite-persistence.service';

@Injectable()
export class TelegramInviteCampaignService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly telegramChannelsSupportService: TelegramChannelsSupportService,
    private readonly telegramInvitePersistenceService: TelegramInvitePersistenceService,
  ) {}

  async attachInviteLinkCampaign(
    userId: string,
    inviteLinkId: string,
    dto: AttachCampaignDto,
  ) {
    const workspaceId =
      await this.telegramChannelsSupportService.workspace(userId);
    const [link, campaign] = await Promise.all([
      this.prisma.telegramInviteLink.findFirst({
        where: { id: inviteLinkId, workspaceId },
        select: {
          id: true,
          telegramChannelId: true,
          adCampaignId: true,
        },
      }),
      this.prisma.adCampaign.findFirst({
        where: { id: dto.adCampaignId, workspaceId },
      }),
    ]);
    if (!link) throw new NotFoundException('Invite link not found');
    if (!campaign) throw new NotFoundException('Campaign not found');
    if (campaign.telegramChannelId !== link.telegramChannelId) {
      throw new BadRequestException(
        'Campaign and invite link must belong to the same channel',
      );
    }
    if (link.adCampaignId !== campaign.id) await rememberLinkOwners(this.prisma, { id: link.id, workspaceId });
    const updated =
      await this.telegramInvitePersistenceService.updateInviteLinkWithRequestedCountFallback(
        {
          where: { id: link.id },
          data: { adCampaignId: campaign.id },
        },
      );
    await ensureDefaultCampaignInviteWindows(this.prisma, workspaceId, [link.telegramChannelId]);
    await this.recalculateCampaignMetricsById(campaign.id, workspaceId);
    return updated;
  }

  async detachInviteLinkCampaign(userId: string, inviteLinkId: string) {
    const workspaceId =
      await this.telegramChannelsSupportService.workspace(userId);
    const link = await this.prisma.telegramInviteLink.findFirst({
      where: { id: inviteLinkId, workspaceId },
      select: {
        id: true,
        adCampaignId: true,
      },
    });
    if (!link) throw new NotFoundException('Invite link not found');
    if (link.adCampaignId) await rememberLinkOwners(this.prisma, { id: link.id, workspaceId });
    const updated =
      await this.telegramInvitePersistenceService.updateInviteLinkWithRequestedCountFallback(
        {
          where: { id: link.id },
          data: { adCampaignId: null },
        },
      );
    if (link.adCampaignId)
      await this.recalculateCampaignMetricsById(link.adCampaignId, workspaceId);
    return updated;
  }

  async recalculateCampaignMetricsById(
    campaignId: string,
    workspaceId: string,
  ) {
    // A campaign of another workspace is never recalculated from here.
    const campaign = await this.prisma.adCampaign.findFirst({
      where: { id: campaignId, workspaceId },
    });
    if (!campaign) return null;
    const links = await this.prisma.telegramInviteLink.findMany({
      // A historic link of another workspace never feeds this campaign.
      where: { adCampaignId: campaignId, workspaceId },
      select: { joinedCount: true, memberLimit: true },
    });
    const joinedCount = links.reduce(
      (sum, link) => sum + creditedJoins(link.joinedCount, link.memberLimit),
      0,
    );
    return this.prisma.adCampaign.update({
      where: { id: campaign.id },
      data: {
        joinedCount,
        leftCount: null,
        netGrowthCount: null,
        cpa:
          joinedCount > 0
            ? Number(campaign.priceInPrimaryCurrency) / joinedCount
            : null,
      },
    });
  }
}
