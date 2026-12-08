import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { PromotionRescheduleDto } from './cross-promotion-reschedule.dto';
import { CrossPromotionNativeRescheduleService } from './cross-promotion-native-reschedule.service';

@UseGuards(JwtAuthGuard)
@Controller('cross-promotion-plans/:id/native-reschedules')
export class CrossPromotionNativeRescheduleController {
  constructor(
    private readonly service: CrossPromotionNativeRescheduleService,
  ) {}
  @Post()
  @HttpCode(202)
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
  @Get(':operationId')
  @Header('Cache-Control', 'private, no-store')
  detail(
    @CurrentUser() user: JwtUser,
    @Param('id') planId: string,
    @Param('operationId', ParseUUIDPipe) operationId: string,
  ) {
    return this.service.detail(user.sub, planId, operationId);
  }
  @Post(':operationId/cancel')
  @HttpCode(200)
  cancel(
    @CurrentUser() user: JwtUser,
    @Param('id') planId: string,
    @Param('operationId', ParseUUIDPipe) operationId: string,
  ) {
    return this.service.cancel(user.sub, planId, operationId);
  }
}
