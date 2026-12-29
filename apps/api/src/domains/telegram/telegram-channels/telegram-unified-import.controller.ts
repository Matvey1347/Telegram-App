import {
  Body,
  Controller,
  Get,
  GoneException,
  Headers,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import type { WorkspaceJobAdmission } from '@telegram-system/shared';
import {
  CurrentUser,
  type JwtUser,
} from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { TelegramUnifiedImportAdmissionService } from './telegram-unified-import-admission.service';
import { TelegramUnifiedImportDto } from './telegram-unified-import.dto';
import { unifiedImportPermissions } from './telegram-unified-import-permissions';
import { TelegramUnifiedImportService } from './telegram-unified-import.service';

@UseGuards(JwtAuthGuard)
@Controller('telegram-channels/:channelId/unified-import')
export class TelegramUnifiedImportController {
  constructor(
    private readonly service: TelegramUnifiedImportService,
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly admission: TelegramUnifiedImportAdmissionService,
  ) {}

  @Post('preview')
  preview(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Body() dto: TelegramUnifiedImportDto,
  ) {
    return this.service.preview(user.sub, channelId, dto);
  }

  @Post('jobs')
  @HttpCode(202)
  async apply(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Headers('x-manifest-hash') manifestHash: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() dto: TelegramUnifiedImportDto,
  ): Promise<WorkspaceJobAdmission> {
    for (const permission of unifiedImportPermissions(dto))
      await this.authorization.require(user.sub, permission);
    return this.admission.admit(user.sub, channelId, dto, manifestHash, key);
  }

  @Get('results/:jobId')
  async outcome(
    @CurrentUser() user: JwtUser,
    @Param('channelId') channelId: string,
    @Param('jobId') jobId: string,
  ) {
    await this.authorization.require(user.sub, 'posts.view');
    return this.admission.outcome(user.sub, channelId, jobId);
  }

  /** Retired: a page opened before `jobs` is told to refresh. */
  @Post('apply-stream')
  retiredStream(): never {
    throw new GoneException({
      code: 'TELEGRAM_POST_IMPORT_STREAM_RETIRED',
      message: 'This page is out of date. Refresh the page and try again.',
      replacement: 'jobs',
    });
  }
}
