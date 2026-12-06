import { Module } from '@nestjs/common';
import { AdCampaignsModule } from '../../growth/ad-campaigns/ad-campaigns.module';
import { TelegramChannelsModule } from '../telegram-channels/telegram-channels.module';
import { DailyAnalyticsSyncService } from './daily-analytics-sync.service';
import { DailyAnalyticsSyncRunReadService } from './daily-analytics-sync-run-read.service';
import { TelegramManualSyncOperationsController } from './telegram-manual-sync-operations.controller';
import { TelegramManualSyncOperationsService } from './telegram-manual-sync-operations.service';
import { TelegramManualSyncWorker } from './telegram-manual-sync-worker.service';
import { TelegramSyncController } from './telegram-sync.controller';
import { TelegramWorkspaceSyncTasksService } from './telegram-workspace-sync-tasks.service';
import { TelegramWorkspaceFullSyncService } from './telegram-workspace-full-sync.service';

@Module({
  imports: [TelegramChannelsModule, AdCampaignsModule],
  controllers: [TelegramSyncController, TelegramManualSyncOperationsController],
  providers: [
    TelegramManualSyncWorker,
    TelegramManualSyncOperationsService,
    DailyAnalyticsSyncRunReadService,
    DailyAnalyticsSyncService,
    TelegramWorkspaceSyncTasksService,
    TelegramWorkspaceFullSyncService,
  ],
  exports: [
    DailyAnalyticsSyncService,
    TelegramWorkspaceSyncTasksService,
    TelegramWorkspaceFullSyncService,
  ],
})
export class TelegramSyncModule {}
