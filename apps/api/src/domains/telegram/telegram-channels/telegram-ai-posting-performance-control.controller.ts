import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsIn,
  IsString,
} from 'class-validator';
import { Body, Controller, Param, Put, UseGuards } from '@nestjs/common';
import { CurrentUser, type JwtUser } from '../../../common/current-user.decorator';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { TelegramAiPostingPerformanceService } from './telegram-ai-posting-performance.service';

class ClassifyTelegramAiPostingPerformanceDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  telegramPostIds!: string[];

  @IsIn(['AD', 'MUTUAL_PROMO', 'EXCLUDED', null])
  classification!: 'AD' | 'MUTUAL_PROMO' | 'EXCLUDED' | null;
}

@UseGuards(JwtAuthGuard)
@Controller('telegram-channels/:id/ai-posting/performance')
export class TelegramAiPostingPerformanceControlController {
  constructor(
    private readonly performance: TelegramAiPostingPerformanceService,
    private readonly authorization: WorkspaceAuthorizationService,
  ) {}

  @Put('classification')
  async classify(
    @CurrentUser() user: JwtUser,
    @Param('id') id: string,
    @Body() dto: ClassifyTelegramAiPostingPerformanceDto,
  ) {
    await this.authorization.require(user.sub, 'posts.editAny');
    return this.performance.classifyPosts(
      user.sub,
      id,
      dto.telegramPostIds,
      dto.classification,
    );
  }
}
