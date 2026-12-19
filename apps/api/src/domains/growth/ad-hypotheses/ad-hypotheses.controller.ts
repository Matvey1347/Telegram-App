import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../../common/current-user.decorator';
import type { JwtUser } from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { AdHypothesesService } from './ad-hypotheses.service';
import { CreateAdHypothesisDto } from './dto/create-ad-hypothesis.dto';
import { UpdateAdHypothesisDto } from './dto/update-ad-hypothesis.dto';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { AdHypothesisCampaignAnalyticsInputDto } from './dto/campaign-analytics-input.dto';
import { AdHypothesisCampaignAnalyticsService } from './ad-hypothesis-campaign-analytics.service';
import {
  AdHypothesisDisplayQueryDto,
  AdHypothesisQueryDto,
} from './dto/ad-hypothesis-query.dto';

@UseGuards(JwtAuthGuard)
@Controller('ad-hypotheses')
export class AdHypothesesController {
  constructor(
    private service: AdHypothesesService,
    private readonly campaignAnalytics: AdHypothesisCampaignAnalyticsService,
    private readonly authorization: WorkspaceAuthorizationService,
  ) {}

  @Get()
  list(@CurrentUser() user: JwtUser, @Query() query: AdHypothesisQueryDto) {
    return this.service.list(user.sub, query);
  }

  @Get(':id/summary')
  summary(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Query() query: AdHypothesisDisplayQueryDto,
  ) {
    return this.service.getHypothesisSummary(
      user.sub,
      id,
      query.displayCurrency,
    );
  }

  @Get(':id/invite-link-history')
  inviteLinkHistory(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    return this.service.inviteLinkHistory(user.sub, id);
  }

  @Get(':id')
  getById(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Query() query: AdHypothesisDisplayQueryDto,
  ) {
    return this.service.getById(user.sub, id, query.displayCurrency);
  }

  @Post()
  async create(
    @CurrentUser() user: JwtUser,
    @Body() dto: CreateAdHypothesisDto,
  ) {
    await this.authorization.require(user.sub, 'advertising.create');
    return this.service.create(user.sub, dto);
  }

  @Patch(':id')
  async update(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: UpdateAdHypothesisDto,
  ) {
    await this.authorization.require(user.sub, 'advertising.editAny');
    return this.service.update(user.sub, id, dto);
  }

  @Patch(':id/campaigns/analytics-input')
  async updateCampaignAnalyticsInput(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: AdHypothesisCampaignAnalyticsInputDto,
  ) {
    await this.authorization.require(user.sub, 'advertising.editAny');
    return this.campaignAnalytics.update(user.sub, id, dto);
  }

  @Delete(':id')
  async remove(@CurrentUser() user: JwtUser, @Param('id') id: string) {
    await this.authorization.require(user.sub, 'advertising.deleteAny');
    return this.service.remove(user.sub, id);
  }
}
