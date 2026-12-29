import { Module } from '@nestjs/common';
import { InviteLinkDiscoveryBudget } from './invite-link-discovery-budget';
import { AdCampaignsModule } from '../../growth/ad-campaigns/ad-campaigns.module';
import { WorkspaceJobsModule } from '../../operations/workspace-jobs/workspace-jobs.module';
import { TelegramChannelsModule } from '../telegram-channels/telegram-channels.module';
import { DailyAnalyticsSyncService } from './daily-analytics-sync.service';
import { DailyAnalyticsSyncRunReadService } from './daily-analytics-sync-run-read.service';
import { TelegramChannelRoleRecovery } from './telegram-channel-role-recovery';
import { TelegramSyncController } from './telegram-sync.controller';
import { TelegramWorkspaceSyncTasksService } from './telegram-workspace-sync-tasks.service';
import { TelegramWorkspaceFullSyncService } from './telegram-workspace-full-sync.service';
import { TelegramWorkspaceSyncAdmissionService } from './telegram-workspace-sync-admission.service';
import { TelegramWorkspaceSyncJob } from './telegram-workspace-sync-job';
import { TelegramInviteLinksAutoSyncService } from './telegram-invite-links-auto-sync.service';

@Module({
  imports: [TelegramChannelsModule, AdCampaignsModule, WorkspaceJobsModule],
  controllers: [TelegramSyncController],
  providers: [
    // Request-scoped sync services must share pacing and account flood backoff.
    { provide: InviteLinkDiscoveryBudget, useFactory: () => new InviteLinkDiscoveryBudget() },
    TelegramChannelRoleRecovery,
    DailyAnalyticsSyncRunReadService,
    DailyAnalyticsSyncService,
    TelegramWorkspaceSyncTasksService,
    TelegramWorkspaceFullSyncService,
    TelegramWorkspaceSyncJob,
    TelegramWorkspaceSyncAdmissionService,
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
