import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { PromotionRescheduleDto } from './cross-promotion-reschedule.dto';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { CrossPromotionLocalRescheduleService } from './cross-promotion-local-reschedule.service';

@UseGuards(JwtAuthGuard)
@Controller('cross-promotion-plans/:id/local-reschedules')
export class CrossPromotionLocalRescheduleController {
  constructor(private readonly service: CrossPromotionLocalRescheduleService) {}

  @Post()
  @HttpCode(200)
  admit(
    @CurrentUser() user: JwtUser,
    @Param('id') planId: string,
    @Body() command: PromotionRescheduleDto,
  ) {
    return this.service.admit(user.sub, planId, command);
  }

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@CurrentUser() user: JwtUser, @Param('id') planId: string) {
    return this.service.list(user.sub, planId);
  }

  @Get('current-plan')
  @Header('Cache-Control', 'private, no-store')
  currentPlan(@CurrentUser() user: JwtUser, @Param('id') planId: string) {
    return this.service.currentPlan(user.sub, planId);
  }

  @Get(':commandId')
  @Header('Cache-Control', 'private, no-store')
  detail(
    @CurrentUser() user: JwtUser,
    @Param('id') planId: string,
    @Param('commandId') commandId: string,
  ) {
    return this.service.detail(user.sub, planId, commandId);
  }
}
