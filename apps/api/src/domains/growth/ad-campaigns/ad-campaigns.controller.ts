import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser } from '../../../common/current-user.decorator';
import type { JwtUser } from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { PaginationQueryDto } from '../../../common/pagination/pagination-query.dto';
import { AdPlacementObservationService } from './ad-placement-observation.service';
import { AdPlacementCollectionService } from './ad-placement-collection.service';
import { CheckAdPlacementsDto } from './ad-placement-check.dto';
import { AdCampaignsService } from './ad-campaigns.service';
import { AdCampaignListReadService } from './ad-campaign-list-read.service';
import { StreamResponseService } from '../../../common/stream/stream-response.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { ForbiddenException } from '@nestjs/common';
import { AdCampaignInviteWindowsService } from './ad-campaign-invite-windows.service';
import { AdCampaignRetentionService } from './ad-campaign-retention.service';
import { SetAdCampaignInviteWindowsDto } from './ad-campaign-invite-windows.dto';
import {
  AdCampaignAnalyticsInputDto,
  AdCampaignDisplayQueryDto,
  CreateAdCampaignDto,
  AdCampaignQueryDto,
  UpdateAdCampaignDto,
} from './dto';
import { AdCampaignFunnelExplanationService } from './ad-campaign-funnel-explanation.service';

@UseGuards(JwtAuthGuard)
@Controller('ad-campaigns')
export class AdCampaignsController {
  constructor(
    private service: AdCampaignsService,
    private readonly listReadService: AdCampaignListReadService,
    private readonly streamResponse: StreamResponseService,
    private readonly inviteWindows: AdCampaignInviteWindowsService,
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly retention: AdCampaignRetentionService,
    private readonly observations: AdPlacementObservationService,
    private readonly funnelExplanations: AdCampaignFunnelExplanationService,
    private readonly placementCollection: AdPlacementCollectionService,
  ) {}

  /** Own-scoped grants are not honored on edit/delete until campaign ownership (assignedMemberId) is enforced per record: only the Any grants allow it. */
  private async requireAny(userId: string, keys: string[]) {
    for (const key of keys) {
      if (await this.authorization.can(userId, key)) return;
    }
    throw new ForbiddenException(`Missing workspace permission: ${keys[0]}`);
  }

  private requireEdit(userId: string) {
    return this.requireAny(userId, ['advertising.editAny']);
  }

  @Get()
  findAll(@CurrentUser() user: JwtUser, @Query() query: AdCampaignQueryDto) {
    return this.listReadService.findAll(user.sub, query);
  }

  @Post()
  async create(@CurrentUser() user: JwtUser, @Body() dto: CreateAdCampaignDto) {
    await this.requireAny(user.sub, ['advertising.create']);
    return this.service.create(user.sub, dto);
  }

  @Get('performance-summary')
  performanceSummary(
    @CurrentUser() user: JwtUser,
    @Query() query: Record<string, string>,
  ) {
    return this.service.performanceSummary(user.sub, query);
  }

  @Get(':id/placement-observations')
  async placementObservations(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Query() query: PaginationQueryDto,
  ) {
    const { workspaceId } = await this.authorization.require(
      user.sub,
      'advertising.view',
    );
    return this.observations.list(
      workspaceId,
      { adCampaignId: id },
      query,
    );
  }

  @Post(':id/placement-observations/check')
  async checkPlacements(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: CheckAdPlacementsDto,
  ) {
    const { workspaceId } = await this.authorization.require(
      user.sub,
      'advertising.editAny',
    );
    return this.placementCollection.check(workspaceId, id, dto.channels);
  }

  @Get(':id')
  findOne(@CurrentUser() user: JwtUser, @Param('id') id: string, @Query() query: AdCampaignDisplayQueryDto) {
    return this.service.findOne(user.sub, id, query.displayCurrency);
  }

  @Post(':id/funnel-explanation')
  async funnelExplanation(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    await this.authorization.require(user.sub, 'advertising.view');
    return this.funnelExplanations.explain(user.sub, id);
  }

  @Get(':id/invite-link-history')
  inviteLinkHistory(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Query('limit') limit?: string,
  ) {
    return this.service.inviteLinkHistory(user.sub, id, Number(limit || 120));
  }

  @Get(':id/retention')
  campaignRetention(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.retention.get(user.sub, id);
  }

  @Get(':id/invite-link-windows')
  inviteLinkWindows(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.inviteWindows.list(user.sub, id);
  }

  @Put(':id/invite-link-windows')
  async setInviteLinkWindows(@CurrentUser() user: JwtUser, @Param('id') id: string, @Body() dto: SetAdCampaignInviteWindowsDto) {
    await this.requireEdit(user.sub);
    return this.inviteWindows.set(user.sub, id, dto);
  }

  @Post(':id/invite-link-windows/refresh')
  async refreshInviteLinkWindows(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    await this.requireEdit(user.sub);
    return this.inviteWindows.refresh(user.sub, id);
  }

  @Get(':id/admission-view-analytics')
  admissionViewAnalytics(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
  ) {
    return this.service.admissionViewAnalytics(user.sub, id);
  }

  @Post(':id/refresh-invite-links')
  async refreshInviteLinks(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Res() response: Response,
  ) {
    await this.requireEdit(user.sub);
    return this.streamResponse.stream(response, {
      eventPrefix: 'ad_campaign.refresh_invite_links',
      // The windows are read without progress: keeps the proxy from hanging up.
      heartbeatIntervalMs: 15_000,
      persistLifecycleLogs: false,
      // Once asked, the whole refresh is done here: a closed page only stops
      // watching it. Saved numbers are read again when the page is back.
      action: async (onProgress) => ({
        ...(await this.service.refreshInviteLinkData(user.sub, id, onProgress)),
        failedWindows: await this.inviteWindows.refresh(user.sub, id),
      }),
    });
  }

  @Patch(':id/analytics-input')
  async updateAnalyticsInput(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: AdCampaignAnalyticsInputDto,
  ) {
    await this.requireEdit(user.sub);
    return this.service.updateAnalyticsInput(user.sub, id, dto);
  }

  @Post(':id/recalculate-analytics')
  async recalculateAnalytics(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    await this.requireEdit(user.sub);
    return this.service.recalculateAnalytics(user.sub, id);
  }

  @Get(':id/analytics-summary')
  analyticsSummary(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.service.analyticsSummary(user.sub, id);
  }

  @Patch(':id')
  async update(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: UpdateAdCampaignDto,
  ) {
    await this.requireEdit(user.sub);
    return this.service.update(user.sub, id, dto);
  }

  @Delete(':id')
  async remove(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    await this.requireAny(user.sub, ['advertising.deleteAny']);
    return this.service.remove(user.sub, id);
  }

  @Get(':id/analytics')
  analytics(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.service.analytics(user.sub, id);
  }
}
