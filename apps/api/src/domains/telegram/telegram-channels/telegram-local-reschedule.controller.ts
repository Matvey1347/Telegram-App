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
import { IsDateString, Matches } from 'class-validator';
import type { TelegramLocalRescheduleCommand } from '@telegram-system/shared';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { TelegramLocalRescheduleService } from './telegram-local-reschedule.service';

export class TelegramLocalRescheduleCommandDto implements TelegramLocalRescheduleCommand {
  @Matches(/^\d{13}:[\da-f-]{36}$/i)
  clientCommandId!: string;

  @IsDateString({ strict: true })
  originalScheduledAt!: string;

  @IsDateString({ strict: true })
  scheduledAt!: string;

  @IsDateString({ strict: true })
  expectedRevision!: string;
}

@UseGuards(JwtAuthGuard)
@Controller(
  'telegram-channels/:channelId/managed-posts/:postId/local-reschedule',
)
export class TelegramLocalRescheduleController {
  constructor(private readonly schedules: TelegramLocalRescheduleService) {}

  @Post()
  @HttpCode(200)
  admit(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Param('postId') postId: string,
    @Body() input: TelegramLocalRescheduleCommandDto,
  ) {
    return this.schedules.admit(user.sub, channelId, postId, input);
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
}
