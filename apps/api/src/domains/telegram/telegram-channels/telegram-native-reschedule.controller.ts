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
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { TelegramLocalRescheduleCommandDto } from './telegram-local-reschedule.controller';
import { TelegramNativeRescheduleService } from './telegram-native-reschedule.service';

@UseGuards(JwtAuthGuard)
@Controller(
  'telegram-channels/:channelId/managed-posts/:postId/native-reschedule',
)
export class TelegramNativeRescheduleController {
  constructor(private readonly schedules: TelegramNativeRescheduleService) {}
  @Post()
  @HttpCode(202)
  admit(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Param('postId') postId: string,
    @Body() input: TelegramLocalRescheduleCommandDto,
  ) {
    return this.schedules.admit(user.sub, channelId, postId, input);
  }
  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Param('postId') postId: string,
  ) {
    return this.schedules.list(user.sub, channelId, postId);
  }
  @Get(':clientCommandId')
  @Header('Cache-Control', 'private, no-store')
  detail(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Param('postId') postId: string,
    @Param('clientCommandId') clientCommandId: string,
  ) {
    return this.schedules.detail(user.sub, channelId, postId, clientCommandId);
  }
  @Post(':clientCommandId/cancel')
  @HttpCode(200)
  cancel(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Param('postId') postId: string,
    @Param('clientCommandId') clientCommandId: string,
  ) {
    return this.schedules.cancel(user.sub, channelId, postId, clientCommandId);
  }
}
