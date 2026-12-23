import { MAX_TELEGRAM_AI_POSTING_BATCH_SIZE } from '@telegram-system/shared';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Put,
  Res,
  UseGuards,
} from '@nestjs/common';
import { TELEGRAM_AI_POSTING_MAX_MEDIA_GUIDANCE_LENGTH, TELEGRAM_AI_POSTING_MAX_MEDIA_REFERENCES, type TelegramAiPostingReferenceAnalysisInput, type TelegramAiPostingRunAccepted } from '@telegram-system/shared';
import { TelegramAiPostingChannelAnalysisService } from './telegram-ai-posting-channel-analysis.service';
import { TelegramAiPostingReferenceAnalysisService } from './telegram-ai-posting-reference-analysis.service';
import type { Response } from 'express';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsObject, IsOptional, IsString, IsUrl, Max, MaxLength, Min } from 'class-validator';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { TelegramAiPostingService } from './telegram-ai-posting.service';
import { TelegramAiPostingGeneratorService } from './telegram-ai-posting-generator.service';
import { TelegramAiPostingBackgroundRunService } from './telegram-ai-posting-background-run.service';
import { TelegramAiPostingTestRunService } from './telegram-ai-posting-test-run.service';
import { TelegramAiPostingFailedRetryService } from './telegram-ai-posting-failed-retry.service';
import { StreamResponseService } from '../../../common/stream/stream-response.service';

class AnalyzeReferencesDto implements TelegramAiPostingReferenceAnalysisInput {
  @IsString() @MaxLength(80) name!: string;
  @IsString() @MaxLength(500) description!: string;
  @IsString() @MaxLength(TELEGRAM_AI_POSTING_MAX_MEDIA_GUIDANCE_LENGTH) generationDescription!: string;
  @IsString() @MaxLength(TELEGRAM_AI_POSTING_MAX_MEDIA_GUIDANCE_LENGTH) searchDescription!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(TELEGRAM_AI_POSTING_MAX_MEDIA_REFERENCES)
  @IsUrl({ protocols: ['https', 'http'], require_protocol: true, disallow_auth: true }, { each: true })
  references!: string[];
}

class SaveTelegramAiPostingDto {
  @IsObject() configuration!: Record<string, unknown>;
  @IsOptional() @IsInt() @Min(1) expectedConfigurationVersion?: number;
  @IsOptional() @IsIn(['TEST', 'REVIEW']) mode?: 'TEST' | 'REVIEW';
  @IsOptional() @IsInt() @Min(1) @Max(365) draftExpirationDays?: number;
}
class ImportTelegramAiPostingSettingsDto {
  @IsInt() schemaVersion!: number;
  @IsObject() configuration!: Record<string, unknown>;
}
class GenerateTelegramAiPostingDto {
  @IsInt() @Min(1) @Max(MAX_TELEGRAM_AI_POSTING_BATCH_SIZE) count!: number;
}
class RegenerateFailedPublicationDto {
  @IsInt() @Min(0) failureIndex!: number;
  @IsInt() @Min(1) expectedVersion!: number;
}
class ReviewTelegramAiPostingDto {
  @IsInt() @Min(0) index!: number;
  @IsInt() @Min(1) expectedVersion!: number;
  @IsIn([
    'approve',
    'reject',
    'edit',
    'save',
    'regenerate-text',
    'regenerate-image',
  ])
  action!:
    | 'approve'
    | 'reject'
    | 'edit'
    | 'save'
    | 'regenerate-text'
    | 'regenerate-image';
  @IsOptional() @IsString() value?: string;
}
@UseGuards(JwtAuthGuard)
@Controller('telegram-channels/:channelId/ai-posting')
export class TelegramAiPostingController {
  constructor(
    private readonly service: TelegramAiPostingService,
    private readonly generator: TelegramAiPostingGeneratorService,
    private readonly testRuns: TelegramAiPostingTestRunService,
    private readonly failedRetry: TelegramAiPostingFailedRetryService,
    private readonly streams: StreamResponseService,
    private readonly referenceAnalysis: TelegramAiPostingReferenceAnalysisService,
    private readonly channelAnalysis: TelegramAiPostingChannelAnalysisService,
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly backgroundRuns: TelegramAiPostingBackgroundRunService,
  ) {}
  @Get() get(@CurrentUser() user: JwtUser, @Param('channelId') id: string) {
    return this.service.get(user.sub, id);
  }
  @Get('content-model') contentModel(@CurrentUser() user: JwtUser, @Param('channelId') id: string) {
    return this.service.contentModelForChannel(user.sub, id);
  }
  @Get('settings/export') exportSettings(@CurrentUser() user: JwtUser, @Param('channelId') id: string) {
    return this.service.exportSettings(user.sub, id);
  }
  @Post('settings/import') async importSettings(@CurrentUser() user: JwtUser, @Param('channelId') id: string, @Body() dto: ImportTelegramAiPostingSettingsDto) {
    await this.authorization.require(user.sub, 'posts.editAny');
    return this.service.importSettings(user.sub, id, dto);
  }
  @Put() async save(
    @CurrentUser() user: JwtUser,
    @Param('channelId') id: string,
    @Body() dto: SaveTelegramAiPostingDto,
  ) {
    await this.authorization.require(user.sub, 'posts.editAny');
    return this.service.save(user.sub, id, dto);
  }
  @Post('media-preferences/analyze-references')
  analyzeReferences(@CurrentUser() user: JwtUser, @Param('channelId') id: string, @Body() dto: AnalyzeReferencesDto) {
    return this.referenceAnalysis.analyze(user.sub, id, dto);
  }
  @Post('channel-analysis')
  @HttpCode(200)
  analyzeChannel(@CurrentUser() user: JwtUser, @Param('channelId') id: string) {
    return this.channelAnalysis.analyze(user.sub, id);
  }
  @Post('generate') async generate(
    @CurrentUser() user: JwtUser,
    @Param('channelId') id: string,
    @Body() dto: GenerateTelegramAiPostingDto,
  ) {
    await this.authorization.require(user.sub, 'posts.create');
    return this.generator.generate(user.sub, id, dto.count);
  }
  @Post('generate/stream') async generateStream(
    @CurrentUser() user: JwtUser,
    @Param('channelId') id: string,
    @Body() dto: GenerateTelegramAiPostingDto,
    @Res() response: Response,
  ) {
    await this.authorization.require(user.sub, 'posts.create');
    return this.streams.stream(response, {
      eventPrefix: 'telegram_ai_posting.generate',
      heartbeatIntervalMs: 15_000,
      action: (onProgress) =>
        this.generator.generate(user.sub, id, dto.count, 'MANUAL', undefined, onProgress),
    });
  }
  @Post('generate/background')
  @HttpCode(202)
  async generateInBackground(
    @CurrentUser() user: JwtUser,
    @Param('channelId') id: string,
    @Body() dto: GenerateTelegramAiPostingDto,
  ): Promise<TelegramAiPostingRunAccepted> {
    await this.authorization.require(user.sub, 'posts.create');
    return this.backgroundRuns.start(user.sub, id, dto.count);
  }
  @Get('test-runs')
  @Header('Cache-Control', 'no-store')
  runs(
    @CurrentUser() user: JwtUser,
    @Param('channelId') id: string,
  ) {
    return this.testRuns.listRuns(user.sub, id);
  }
  @Get('test-runs/:runId/progress')
  @Header('Cache-Control', 'no-store')
  runProgress(
    @CurrentUser() user: JwtUser,
    @Param('channelId') id: string,
    @Param('runId') runId: string,
  ) {
    return this.testRuns.readRunProgress(user.sub, id, runId);
  }
  @Delete('test-runs') async clearTestRuns(
    @CurrentUser() user: JwtUser,
    @Param('channelId') id: string,
  ) {
    await this.authorization.require(user.sub, 'posts.editAny');
    return this.testRuns.clearHistory(user.sub, id);
  }
  @Post('test-runs/:runId/stop')
  @HttpCode(200)
  async stopTestRun(
    @CurrentUser() user: JwtUser,
    @Param('channelId') id: string,
    @Param('runId') runId: string,
  ) {
    await this.authorization.require(user.sub, 'posts.editAny');
    return this.testRuns.stopRun(user.sub, id, runId);
  }
  @Post('test-runs/:runId/regenerate-failure/stream') async regenerateFailure(
    @CurrentUser() user: JwtUser,
    @Param('channelId') id: string,
    @Param('runId') runId: string,
    @Body() dto: RegenerateFailedPublicationDto,
    @Res() response: Response,
  ) {
    await this.authorization.require(user.sub, 'posts.create');
    return this.streams.stream(response, {
      eventPrefix: 'telegram_ai_posting.retry_failed_publication',
      heartbeatIntervalMs: 15_000,
      action: (onProgress) =>
        this.failedRetry.regenerateFailedPublication(
          user.sub,
          id,
          runId,
          dto.failureIndex,
          dto.expectedVersion,
          onProgress,
        ),
    });
  }
  @Post('test-runs/:runId/bot-image') async prepareBotImage(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Param('runId') runId: string,
    @Body() input: Parameters<TelegramAiPostingTestRunService['prepareBotImage']>[3],
  ) {
    await this.authorization.require(user.sub, 'posts.editAny');
    return this.testRuns.prepareBotImage(user.sub, channelId, runId, input);
  }

  @Post('test-runs/:runId/watermark-preview') async previewWatermark(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Param('runId') runId: string,
    @Body() input: Parameters<TelegramAiPostingTestRunService['previewWatermark']>[3],
  ) {
    await this.authorization.require(user.sub, 'posts.editAny');
    return this.testRuns.previewWatermark(user.sub, channelId, runId, input);
  }

  @Post('test-runs/:runId/review') async review(
    @CurrentUser() user: JwtUser,
    @Param('channelId') id: string,
    @Param('runId') runId: string,
    @Body() dto: ReviewTelegramAiPostingDto,
  ) {
    await this.authorization.require(user.sub, 'posts.editAny');
    return this.testRuns.reviewPublication(
      user.sub,
      id,
      runId,
      dto.index,
      dto.expectedVersion,
      dto.action,
      dto.value,
    );
  }
}
