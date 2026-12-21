import { AUTOPILOT_BATCH_BUDGETS } from '../../operations/ai/ai-autopilot-batch-budget';
import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { IsBoolean, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { APPROVED_AUTOPILOT_BATCH_MAX_COUNT } from './telegram-ai-posting-autopilot-policy';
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

class RequestAutopilotBatchDto {
  @IsOptional() @IsString() batchId?: string;
  @IsOptional() @IsBoolean() consolidateReport?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(AUTOPILOT_BATCH_BUDGETS.APPROVED_18_USD.channelCents) spendLimitCents?: number;
  @IsInt() @Min(1) @Max(APPROVED_AUTOPILOT_BATCH_MAX_COUNT) count!: number;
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

  @Post('batch')
  @HttpCode(202)
  requestBatch(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Body() dto: RequestAutopilotBatchDto,
  ) {
    return this.settings.requestBatch(user.sub, channelId, dto);
  }
}
