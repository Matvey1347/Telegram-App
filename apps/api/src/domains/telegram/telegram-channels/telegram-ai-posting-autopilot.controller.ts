import { Body, Controller, Get, Param, Put, Query, UseGuards } from '@nestjs/common';
import { IsBoolean, IsOptional, IsString } from 'class-validator';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { TelegramAiPostingAutopilotSettingsService } from './telegram-ai-posting-autopilot-settings.service';

import { TelegramAiPostingAnalyticsService } from './telegram-ai-posting-analytics.service';

class PostingAnalyticsDto {
  @IsOptional() @IsString() from?: string;
  @IsOptional() @IsString() to?: string;
}

class SetAutopilotDto {
  @IsBoolean() enabled!: boolean;
}

@UseGuards(JwtAuthGuard)
@Controller('telegram-channels/:channelId/ai-posting/autopilot')
export class TelegramAiPostingAutopilotController {
  constructor(
    private readonly analytics: TelegramAiPostingAnalyticsService,
    private readonly settings: TelegramAiPostingAutopilotSettingsService,
  ) {}

  @Get()
  read(@CurrentUser() user: JwtUser, @Param('channelId') channelId: string) {
    return this.settings.read(user.sub, channelId);
  }

  @Get('costs')
  readCosts(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Query() query: PostingAnalyticsDto,
  ) {
    return this.analytics.read(user.sub, channelId, query);
  }

  @Put()
  update(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Body() dto: SetAutopilotDto,
  ) {
    return this.settings.update(user.sub, channelId, dto);
  }
}
