import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../../common/current-user.decorator';
import type { JwtUser } from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { PaginationQueryDto } from '../../../common/pagination/pagination-query.dto';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { CheckAdPlacementsDto } from './ad-placement-check.dto';
import { AdPlacementCollectionService } from './ad-placement-collection.service';
import { AdPlacementObservationService } from './ad-placement-observation.service';

/** Where the partner of an exchange published our post (R109). */
@UseGuards(JwtAuthGuard)
@Controller('cross-promotion-plans/:id/placement-observations')
export class AdPlacementPlanController {
  constructor(
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly observations: AdPlacementObservationService,
    private readonly collection: AdPlacementCollectionService,
  ) {}

  @Get()
  async list(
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
      { crossPromotionPlanId: id },
      query,
    );
  }

  @Post('check')
  async check(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: CheckAdPlacementsDto,
  ) {
    const { workspaceId } = await this.authorization.require(
      user.sub,
      'advertising.editAny',
    );
    return this.collection.checkPlan(workspaceId, id, dto.channels);
  }
}
