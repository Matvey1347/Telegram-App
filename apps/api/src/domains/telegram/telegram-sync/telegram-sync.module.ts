import { Module } from '@nestjs/common';
import { AdCampaignsModule } from '../../growth/ad-campaigns/ad-campaigns.module';
import { TelegramChannelsModule } from '../telegram-channels/telegram-channels.module';
import { DailyAnalyticsSyncService } from './daily-analytics-sync.service';
import { DailyAnalyticsSyncRunReadService } from './daily-analytics-sync-run-read.service';
import { TelegramSyncController } from './telegram-sync.controller';
import { TelegramWorkspaceSyncTasksService } from './telegram-workspace-sync-tasks.service';
import { TelegramWorkspaceFullSyncService } from './telegram-workspace-full-sync.service';
import { TelegramInviteLinksAutoSyncService } from './telegram-invite-links-auto-sync.service';

@Module({
  imports: [TelegramChannelsModule, AdCampaignsModule],
  controllers: [TelegramSyncController],
  providers: [
    DailyAnalyticsSyncRunReadService,
    DailyAnalyticsSyncService,
    TelegramWorkspaceSyncTasksService,
    TelegramWorkspaceFullSyncService,
    TelegramInviteLinksAutoSyncService,
  ],
  exports: [
    DailyAnalyticsSyncService,
    TelegramWorkspaceSyncTasksService,
    TelegramWorkspaceFullSyncService,
    TelegramInviteLinksAutoSyncService,
  ],
})
export class TelegramSyncModule {}
