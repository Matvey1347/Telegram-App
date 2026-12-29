import {
  Body,
  Controller,
  HttpCode,
  Param,
  Post,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { PROMOTION_SCHEDULE_KEYS } from '@telegram-system/shared';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { CrossPromotionPendingPlacementsService } from './cross-promotion-pending-placements.service';
import {
  CrossPromotionPermissionGuard,
  VpPermission,
} from './cross-promotion-permission.guard';
import { CrossPromotionPlanHold } from './cross-promotion-plan-hold.interceptor';
import { AddCrossPromotionPendingPublicationDto } from './dto';

/** Publications of a plan whose post is added later. */
@UseGuards(JwtAuthGuard, CrossPromotionPermissionGuard)
@Controller('cross-promotion-plans/:id/pending-placements/:pendingId')
export class CrossPromotionPendingPlacementsController {
  constructor(
    private readonly service: CrossPromotionPendingPlacementsService,
    private readonly authorization: WorkspaceAuthorizationService,
  ) {}

  /** Adds its post; a post in my channels is scheduled in Telegram. */
  @Post('publication')
  @VpPermission('advertising.editAny')
  @UseInterceptors(CrossPromotionPlanHold)
  @HttpCode(200)
  addPublication(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('pendingId') pendingId: string,
    @Body() dto: AddCrossPromotionPendingPublicationDto,
  ) {
    return this.service.addPublication(user.sub, id, pendingId, dto, () =>
      this.authorization.requireAny(user.sub, PROMOTION_SCHEDULE_KEYS),
    );
  }

  /** Drops it without a publication. */
  @Post('dismiss')
  @VpPermission('advertising.editAny')
  @UseInterceptors(CrossPromotionPlanHold)
  @HttpCode(200)
  dismiss(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Param('pendingId') pendingId: string,
  ) {
    return this.service.dismiss(user.sub, id, pendingId);
  }
}
