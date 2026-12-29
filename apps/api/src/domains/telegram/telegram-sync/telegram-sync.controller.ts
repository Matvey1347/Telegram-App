import {
  Body,
  Controller,
  Get,
  GoneException,
  Headers,
  HttpCode,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../../common/current-user.decorator';
import type { JwtUser } from '../../../common/current-user.decorator';
import { JwtAuthGuard } from '../../../common/jwt-auth.guard';
import { WorkspaceService } from '../../../common/workspace.service';
import { WorkspaceAuthorizationService } from '../../workspace/workspace-authorization/workspace-authorization.service';
import { DailyAnalyticsSyncService } from './daily-analytics-sync.service';
import { DailyAnalyticsSyncRunReadService } from './daily-analytics-sync-run-read.service';
import { TelegramWorkspaceSyncAdmissionService } from './telegram-workspace-sync-admission.service';
import { TelegramWorkspaceManualSyncDto } from './telegram-workspace-sync.dto';

@UseGuards(JwtAuthGuard)
@Controller('telegram-sync')
export class TelegramSyncController {
  constructor(
    private workspaceService: WorkspaceService,
    private readonly analyticsRuns: DailyAnalyticsSyncRunReadService,
    private dailyAnalyticsSyncService: DailyAnalyticsSyncService,
    private readonly authorization: WorkspaceAuthorizationService,
    private readonly admission: TelegramWorkspaceSyncAdmissionService,
  ) {}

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

  /** Retired: a page opened before `jobs` is told to refresh. */
  @Post(['workspace-channels/run', 'workspace-channels/run-stream'])
  retiredWorkspaceSync(): never {
    throw new GoneException({
      code: 'TELEGRAM_CHANNEL_SYNC_STREAM_RETIRED',
      message: 'This page is out of date. Refresh the page and try again.',
      replacement: 'workspace-channels/jobs',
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
