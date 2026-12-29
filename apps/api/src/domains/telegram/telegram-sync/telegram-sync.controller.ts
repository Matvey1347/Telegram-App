import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser } from '../../../common/current-user.decorator';
import type { JwtUser } from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { WorkspaceService } from '../../../common/workspace.service';
import { StreamResponseService } from '../../../common/stream/stream-response.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { DailyAnalyticsSyncService } from './daily-analytics-sync.service';
import { DailyAnalyticsSyncRunReadService } from './daily-analytics-sync-run-read.service';
import { TelegramWorkspaceFullSyncService } from './telegram-workspace-full-sync.service';
import { TelegramWorkspaceSyncAdmissionService } from './telegram-workspace-sync-admission.service';
import { TelegramWorkspaceManualSyncDto } from './telegram-workspace-sync.dto';

@UseGuards(JwtAuthGuard)
@Controller('telegram-sync')
export class TelegramSyncController {
  constructor(
    private workspaceService: WorkspaceService,
    private readonly analyticsRuns: DailyAnalyticsSyncRunReadService,
    private dailyAnalyticsSyncService: DailyAnalyticsSyncService,
    private telegramWorkspaceFullSyncService: TelegramWorkspaceFullSyncService,
    private streamResponse: StreamResponseService,
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly admission: TelegramWorkspaceSyncAdmissionService,
  ) {}

  @Post('workspace-channels/run')
  async runWorkspaceSync(
    @CurrentUser() user: JwtUser,
    @Body() dto: TelegramWorkspaceManualSyncDto,
  ) {
    await this.authorization.require(user.sub, 'channels.editAny');
    const workspaceId = await this.workspaceService.resolveWorkspaceIdForUser(
      user.sub,
    );
    return this.telegramWorkspaceFullSyncService.syncWorkspace({
      workspaceId,
      actor: { type: 'MANUAL', userId: user.sub },
      selection: dto.selection,
    });
  }

  /** Starts the job that synchronizes every channel, one after another. */
  @Post('workspace-channels/jobs')
  @HttpCode(202)
  async admitWorkspaceSync(
    @CurrentUser() user: JwtUser,
    @Headers('idempotency-key') key: string | undefined,
    @Body() dto: TelegramWorkspaceManualSyncDto,
  ) {
    await this.authorization.require(user.sub, 'channels.editAny');
    return this.admission.admit(user.sub, dto.selection, key);
  }

  @Post('workspace-channels/run-stream')
  async streamWorkspaceSync(
    @CurrentUser() user: JwtUser,
    @Body() dto: TelegramWorkspaceManualSyncDto,
    @Res() response: Response,
  ) {
    await this.authorization.require(user.sub, 'channels.editAny');
    const workspaceId = await this.workspaceService.resolveWorkspaceIdForUser(
      user.sub,
    );
    return this.streamResponse.stream(response, {
      eventPrefix: 'telegram_workspace.manual_sync_stream',
      action: (onProgress, signal) =>
        this.telegramWorkspaceFullSyncService.syncWorkspace({
          workspaceId,
          actor: { type: 'MANUAL', userId: user.sub },
          selection: dto.selection,
          onProgress,
          signal,
        }),
    });
  }

  @Post('daily-analytics/run')
  async runDailyAnalytics(@CurrentUser() user: JwtUser) {
    await this.authorization.require(user.sub, 'channels.editAny');
    const workspaceId = await this.workspaceService.resolveWorkspaceIdForUser(
      user.sub,
    );
    return this.dailyAnalyticsSyncService.runDailyAnalyticsSync({
      workspaceId,
      source: 'manual',
    });
  }

  @Get('daily-analytics/last-run')
  async lastRun(@CurrentUser() user: JwtUser) {
    const workspaceId = await this.workspaceService.resolveWorkspaceIdForUser(
      user.sub,
    );
    return this.analyticsRuns.lastRun(workspaceId);
  }

  @Get('daily-analytics/runs')
  async runs(@CurrentUser() user: JwtUser, @Query('limit') limit?: string) {
    const workspaceId = await this.workspaceService.resolveWorkspaceIdForUser(
      user.sub,
    );
    return this.analyticsRuns.runs(workspaceId, limit);
  }
}
