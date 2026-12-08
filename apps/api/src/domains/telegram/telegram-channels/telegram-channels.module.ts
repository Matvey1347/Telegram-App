import { TelegramAiPostingAnalyticsService } from './telegram-ai-posting-analytics.service';
import { TelegramAiPostingAutopilotSettingsService } from './telegram-ai-posting-autopilot-settings.service';
import { TelegramAiPostingAutopilotChannelService } from './telegram-ai-posting-autopilot-channel.service';
import { TelegramAiPostingAutopilotService } from './telegram-ai-posting-autopilot.service';
import { TelegramAiPostingAutopilotController } from './telegram-ai-posting-autopilot.controller';
import { TelegramAiPostingAutopilotNotificationService } from './telegram-ai-posting-autopilot-notification.service';
import { TelegramManagedPostNativeRecoveryStore } from './telegram-managed-post-native-recovery.store';
import { TelegramOperatorSendService } from './telegram-operator-send.service';
import {
  TelegramOperatorContractController,
  TelegramProductionRecoveryTransportController,
} from './telegram-production-recovery-transport.controller';
import { TelegramProductionRecoveryTransportService } from './telegram-production-recovery-transport.service';
import { ChannelAvatarEmojiProcessorService } from './channel-avatar-emoji-processor.service';
import { ChannelAvatarEmojiController } from './channel-avatar-emoji.controller';
import { ChannelAvatarEmojiService } from './channel-avatar-emoji.service';
import { ChannelAvatarEmojiPublisherService } from './channel-avatar-emoji-publisher.service';
import { ChannelAvatarEmojiWorkerService } from './channel-avatar-emoji-worker.service';
import { ChannelAvatarEmojiApi } from '@api/telegram/shared/emoji/channel-avatar-emoji-api';
import { ChannelAvatarPhotoService } from '@api/telegram/shared/emoji/channel-avatar-photo.service';
import { TelegramManagedPostDeliveryAlertsService } from './telegram-managed-post-delivery-alerts.service';
import { TelegramManagedPostDeliveryDispatcherService } from './telegram-managed-post-delivery-dispatcher.service';
import { TelegramManagedPostSendJournalService } from './telegram-managed-post-send-journal.service';
import { forwardRef, Module } from '@nestjs/common';
import { OperationsNotificationsModule } from '../../operations/notifications/operations-notifications.module';
import { AiModule } from '../../operations/ai/ai.module';
import { TelegramChannelRemindersController } from './telegram-channel-reminders.controller';
import { TelegramChannelRemindersService } from './telegram-channel-reminders.service';
import { TelegramChannelRemindersDueService } from './telegram-channel-reminders-due.service';
import { TelegramChannelsController } from './telegram-channels.controller';
import { TelegramChannelPostGroupsController } from './telegram-channel-post-groups.controller';
import { TelegramAiPostingController } from './telegram-ai-posting.controller';
import { TelegramAiPostingChatController } from './telegram-ai-posting-chat.controller';
import { TelegramAiPostingChatService } from './telegram-ai-posting-chat.service';
import { TelegramAiPostingChatSourcesService } from './telegram-ai-posting-chat-sources.service';
import { TelegramAiPostingChatMediaService } from './telegram-ai-posting-chat-media.service';
import { TelegramAiPostingService } from './telegram-ai-posting.service';
import { TelegramAiPostingGeneratorService } from './telegram-ai-posting-generator.service';
import { TelegramAiPostingSourceService } from './telegram-ai-posting-source.service';
import { TelegramAiPostingContentModelService } from './telegram-ai-posting-content-model.service';
import { TelegramAiPostingStructureService } from './telegram-ai-posting-structure.service';
import { TelegramAiPostingChannelAnalysisService } from './telegram-ai-posting-channel-analysis.service';
import { TelegramAiPostingReferenceAnalysisService } from './telegram-ai-posting-reference-analysis.service';
import { TelegramAiPostingImageService } from './telegram-ai-posting-image.service';
import { TelegramAiPostingTestRunService } from './telegram-ai-posting-test-run.service';
import { TelegramAiPostingRuleFeedbackService } from './telegram-ai-posting-rule-feedback.service';
import { TelegramAiPostingFailedRetryService } from './telegram-ai-posting-failed-retry.service';
import { TelegramAiPostingRhythmService } from './telegram-ai-posting-rhythm.service';
import { TelegramAiPostingRhythmController } from './telegram-ai-posting-rhythm.controller';
import {
  TelegramPublicationSchedulesController,
  TelegramChannelPublicationScheduleController,
} from './telegram-publication-schedules.controller';
import { TelegramPublicationSchedulesService } from './telegram-publication-schedules.service';
import { TelegramContentHypothesesController } from './telegram-content-hypotheses.controller';
import { TelegramContentHypothesesService } from './telegram-content-hypotheses.service';
import { TelegramUnifiedImportController } from './telegram-unified-import.controller';
import { TelegramUnifiedImportService } from './telegram-unified-import.service';
import { TelegramDraftImportOperationsService } from './telegram-draft-import-operations.service';
import { TelegramDraftImportWorker } from './telegram-draft-import-worker.service';
import { TelegramChannelsService } from './telegram-channels.service';
import { TelegramMtprotoClient } from '@api/telegram/shared/mtproto/telegram-mtproto.client';
import { TelegramSourceAccessService } from '@api/telegram/shared/imports/telegram-source-access.service';
import { TelegramChannelAnalyticsService } from './telegram-channel-analytics.service';
import { TelegramPostCalendarPlannerService } from './telegram-post-calendar-planner.service';
import { AdCampaignsModule } from '../../growth/ad-campaigns/ad-campaigns.module';
import { TelegramManagedPostIdentityService } from './telegram-managed-post-identity.service';
import { TelegramBotApiClient } from '@api/telegram/shared/bot/telegram-bot-api.client';
import { TelegramChannelGptContextExporter } from './telegram-channel-gpt-context-exporter.service';
import { TelegramChannelAiPlanningContextService } from './telegram-channel-ai-planning-context.service';
import { TelegramSystemBotConfigService } from '../telegram-system-bot/telegram-system-bot-config.service';
import { TelegramBroadcastStatsService } from './telegram-broadcast-stats.service';
import { TelegramChannelAdmissionSyncService } from './telegram-channel-admission-sync.service';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import { TelegramChannelCatalogService } from './telegram-channel-catalog.service';
import { TelegramChannelFinancialReadService } from './telegram-channel-financial-read.service';
import { TelegramChannelBookingReadService } from './telegram-channel-booking-read.service';
import { TelegramChannelAdPricingReadService } from './telegram-channel-ad-pricing-read.service';
import { TelegramChannelAudienceTrendReadService } from './telegram-channel-audience-trend-read.service';
import { TelegramChannelPerformanceHistoryService } from './telegram-channel-performance-history.service';
import { TelegramChannelHistoricalSyncService } from './telegram-channel-historical-sync.service';
import { TelegramChannelImportPolicyService } from './telegram-channel-import-policy.service';
import { TelegramChannelImportService } from './telegram-channel-import.service';
import { TelegramChannelImportPreparationService } from './telegram-channel-import-preparation.service';
import { TelegramPrivateChannelJoinJournalService } from './telegram-private-channel-join-journal.service';
import { TelegramChannelInsightsService } from './telegram-channel-insights.service';
import { TelegramChannelLifecycleService } from './telegram-channel-lifecycle.service';
import { TelegramChannelReadModelsService } from './telegram-channel-read-models.service';
import { TelegramChannelContentReadService } from './telegram-channel-content-read.service';
import { TelegramChannelDeepSyncService } from './telegram-channel-deep-sync.service';
import { TelegramInviteCampaignService } from './telegram-invite-campaign.service';
import { TelegramManagedPostCalendarService } from './telegram-managed-post-calendar.service';
import { TelegramManagedPostDeletionService } from './telegram-managed-post-deletion.service';
import { TelegramManagedPostGroupBulkService } from './telegram-managed-post-group-bulk.service';
import { TelegramManagedPostLinksService } from './telegram-managed-post-links.service';
import { TelegramManagedPostImportService } from './telegram-managed-post-import.service';
import { TelegramManagedPostImportParserService } from './telegram-managed-post-import-parser.service';
import { TelegramChannelSchemaCompatibilityService } from './telegram-channel-schema-compatibility.service';
import { TelegramChannelSyncOrchestrator } from './telegram-channel-sync.orchestrator';
import { TelegramChannelSyncResultService } from './telegram-channel-sync-result.service';
import { TelegramChannelWorkbookExportService } from './telegram-channel-workbook-export.service';
import { TelegramChannelWorkbookDataService } from './telegram-channel-workbook-data.service';
import { TelegramChannelWorkbookWriter } from './telegram-channel-workbook.writer';
import { TelegramChannelWorkbookSheetWriter } from './telegram-channel-workbook-sheet.writer';
import { TelegramChannelsSupportService } from './telegram-channels-support.service';
import { TelegramInviteAttributionService } from './telegram-invite-attribution.service';
import { TelegramInviteHistoryService } from './telegram-invite-history.service';
import { TelegramInvitePersistenceService } from './telegram-invite-persistence.service';
import { TelegramInviteSnapshotStore } from './telegram-invite-snapshot.store';
import { TelegramInviteSyncService } from './telegram-invite-sync.service';
import { TelegramInviteLinkRegistrationService } from './telegram-invite-link-registration.service';
import { TelegramInviteLinkOperationsController } from './telegram-invite-link-operations.controller';
import { TelegramInviteLinkOperationsService } from './telegram-invite-link-operations.service';
import { TelegramInviteLinkOperationWorker } from './telegram-invite-link-operation-worker.service';
import { TelegramInviteLinkMaintenanceService } from './telegram-invite-link-maintenance.service';
import { TelegramInviteLinkCreatorService } from '@api/telegram/shared/invites/telegram-invite-link-creator.service';
import { TelegramManagedPostBulkService } from './telegram-managed-post-bulk.service';
import { TelegramManagedPostCommandService } from './telegram-managed-post-command.service';
import { TelegramManagedPostEditTransportService } from './telegram-managed-post-edit-transport.service';
import { TelegramManagedPostGroupPresentationService } from './telegram-managed-post-group-presentation.service';
import { TelegramManagedPostHistoryService } from './telegram-managed-post-history.service';
import { TelegramManagedPostMoveService } from './telegram-managed-post-move.service';
import { TelegramManagedPostPresentationService } from './telegram-managed-post-presentation.service';
import { TelegramManagedPostPublicationService } from './telegram-managed-post-publication.service';
import { TelegramManagedPostPublisherService } from './telegram-managed-post-publisher.service';
import { TelegramManagedPostPremiumEmojiRepairService } from './telegram-managed-post-premium-emoji-repair.service';
import { TelegramManagedPostQueryService } from './telegram-managed-post-query.service';
import { TelegramManagedPostSyntheticReadService } from './telegram-managed-post-synthetic-read.service';
import { TelegramManagedPostReconciliationService } from './telegram-managed-post-reconciliation.service';
import { TelegramManagedPostRemoteSyncService } from './telegram-managed-post-remote-sync.service';
import { TelegramManagedPostRemoteLoaderService } from './telegram-managed-post-remote-loader.service';
import { TelegramManagedPostRevisionStore } from './telegram-managed-post-revision.store';
import { TelegramPostGroupsService } from './telegram-post-groups.service';
import { TelegramPostGroupStore } from './telegram-post-group.store';
import { TelegramPostMetricsService } from './telegram-post-metrics.service';
import { TelegramRemoteScheduledPostImportService } from './telegram-remote-scheduled-post-import.service';
import { TelegramPostMediaBackfillService } from './telegram-post-media-backfill.service';
import { TelegramManagedPostMediaStorageService } from './telegram-managed-post-media-storage.service';
import { TelegramSystemPostGroupsService } from './telegram-system-post-groups.service';
import { TelegramManagedPostRecoveryController } from './telegram-managed-post-recovery.controller';
import { TelegramLocalRescheduleController } from './telegram-local-reschedule.controller';
import { TelegramLocalRescheduleService } from './telegram-local-reschedule.service';
import { TelegramNativeRescheduleController } from './telegram-native-reschedule.controller';
import { TelegramNativeRescheduleService } from './telegram-native-reschedule.service';
import { TelegramNativeRescheduleWorker } from './telegram-native-reschedule-worker.service';
import { TelegramRescheduleBatchController } from './telegram-reschedule-batch.controller';
import { TelegramRescheduleBatchService } from './telegram-reschedule-batch.service';
import { TelegramRescheduleBatchWorker } from './telegram-reschedule-batch-worker.service';
import { TelegramManagedPostScheduledResetService } from './telegram-managed-post-scheduled-reset.service';
import { TelegramManagedPostReschedulerService } from './telegram-managed-post-rescheduler.service';
import { TelegramManagedPostRecoverySnapshotService } from './telegram-managed-post-recovery-snapshot.service';
import { TelegramManagedPostInitialNativeReconciliationService } from './telegram-managed-post-initial-native-reconciliation.service';
import { TelegramManagedPostLegacyNativeIdentityService } from './telegram-managed-post-legacy-native-identity.service';
import { TelegramManagedPostNativeCancellationReconciliationService } from './telegram-managed-post-native-cancellation-reconciliation.service';
import { TelegramPostCalendarPlannerController } from './telegram-post-calendar-planner.controller';
import { TelegramChannelBoundedReadsController } from './telegram-channel-bounded-reads.controller';
import { TelegramManagedPostLookupService } from './telegram-managed-post-lookup.service';
import { TelegramPostGroupSummaryReadService } from './telegram-post-group-summary-read.service';
import { TelegramManagedPostRemoteDeletionService } from './telegram-managed-post-remote-deletion.service';
import { TelegramManagedPostRemoteDeleteExecutor } from './telegram-managed-post-remote-delete-executor.service';
import { TelegramManagedPostMediaController } from './telegram-managed-post-media.controller';
import { TelegramChannelInviteLinkRegistrationController } from './telegram-channel-invite-link-registration.controller';
import { TelegramChannelImportController } from './telegram-channel-import.controller';
import { TelegramMixedChannelImportController } from './telegram-mixed-channel-import.controller';
import { TelegramMixedChannelImportService } from './telegram-mixed-channel-import.service';
import { TelegramPublicChannelImportOperationsService } from './telegram-public-channel-import-operations.service';
import { TelegramPublicChannelImportWorker } from './telegram-public-channel-import-worker.service';
import { TelegramPrivateChannelImportOperationsService } from './telegram-private-channel-import-operations.service';
import { TelegramPrivateChannelImportWorker } from './telegram-private-channel-import-worker.service';
import { TelegramPostBatchesController } from './telegram-post-batches.controller';
import { TelegramPostBatchDispatchOperationsController } from './telegram-post-batch-dispatch-operations.controller';
import { TelegramPostBatchDispatchOperationsService } from './telegram-post-batch-dispatch-operations.service';
import { TelegramPostBatchReadService } from './telegram-post-batch-read.service';
import { TelegramPostBatchSummaryService } from './telegram-post-batch-summary.service';
import { TelegramPostBatchStatusService } from './telegram-post-batch-status.service';
import { TelegramPostBatchClaimLeaseService } from './telegram-post-batch-claim-lease.service';
import { TelegramPostBatchCommandService } from './telegram-post-batch-command.service';
import { TelegramPostBatchImportService } from './telegram-post-batch-import.service';
import { TelegramPostBatchDispatchService } from './telegram-post-batch-dispatch.service';
import { TelegramPostBatchLifecycleService } from './telegram-post-batch-lifecycle.service';
import { TelegramPostBatchDueReadService } from './telegram-post-batch-due-read.service';
import { TelegramPostBatchPublicationRunnerService } from './telegram-post-batch-publication-runner.service';
import { TelegramChannelTrafficAttributionReadService } from './telegram-channel-traffic-attribution-read.service';
import { TelegramChannelTrafficAttributionService } from './telegram-channel-traffic-attribution.service';

@Module({
  imports: [
    forwardRef(() => AdCampaignsModule),
    OperationsNotificationsModule,
    AiModule,
  ],
  controllers: [
    TelegramProductionRecoveryTransportController,
    TelegramOperatorContractController,
    ChannelAvatarEmojiController,
    TelegramChannelPostGroupsController,
    TelegramChannelImportController,
    TelegramMixedChannelImportController,
    TelegramInviteLinkOperationsController,
    TelegramChannelsController,
    TelegramAiPostingController,
    TelegramAiPostingAutopilotController,
    TelegramAiPostingChatController,
    TelegramAiPostingRhythmController,
    TelegramChannelRemindersController,
    TelegramPublicationSchedulesController,
    TelegramChannelPublicationScheduleController,
    TelegramContentHypothesesController,
    TelegramUnifiedImportController,
    TelegramManagedPostRecoveryController,
    TelegramLocalRescheduleController,
    TelegramNativeRescheduleController,
    TelegramRescheduleBatchController,
    TelegramPostCalendarPlannerController,
    TelegramChannelBoundedReadsController,
    TelegramManagedPostMediaController,
    TelegramChannelInviteLinkRegistrationController,
    TelegramPostBatchDispatchOperationsController,
    TelegramPostBatchesController,
  ],
  providers: [
    TelegramManagedPostNativeRecoveryStore,
    TelegramProductionRecoveryTransportService,
    TelegramOperatorSendService,
    ChannelAvatarEmojiService,
    ChannelAvatarEmojiProcessorService,
    ChannelAvatarEmojiPublisherService,
    ChannelAvatarEmojiWorkerService,
    ChannelAvatarEmojiApi,
    ChannelAvatarPhotoService,
    TelegramChannelsService,
    TelegramAiPostingService,
    TelegramAiPostingContentModelService,
    TelegramAiPostingChatService,
    TelegramAiPostingChatSourcesService,
    TelegramAiPostingChatMediaService,
    TelegramAiPostingGeneratorService,
    TelegramAiPostingAutopilotService,
    TelegramAiPostingAutopilotChannelService,
    TelegramAiPostingAutopilotSettingsService,
    TelegramAiPostingAnalyticsService,
    TelegramAiPostingAutopilotNotificationService,
    TelegramAiPostingSourceService,
    TelegramAiPostingStructureService,
    TelegramAiPostingImageService,
    TelegramAiPostingReferenceAnalysisService,
    TelegramAiPostingChannelAnalysisService,
    TelegramAiPostingTestRunService,
    TelegramAiPostingRuleFeedbackService,
    TelegramAiPostingFailedRetryService,
    TelegramAiPostingRhythmService,
    TelegramChannelRemindersService,
    TelegramChannelRemindersDueService,
    TelegramPublicationSchedulesService,
    TelegramContentHypothesesService,
    TelegramUnifiedImportService,
    TelegramDraftImportOperationsService,
    TelegramDraftImportWorker,
    TelegramPublicChannelImportOperationsService,
    TelegramMixedChannelImportService,
    TelegramPublicChannelImportWorker,
    TelegramPrivateChannelImportOperationsService,
    TelegramPrivateChannelImportWorker,
    TelegramChannelAnalyticsService,
    TelegramPostCalendarPlannerService,
    TelegramManagedPostIdentityService,
    TelegramMtprotoClient,
    TelegramSourceAccessService,
    TelegramBotApiClient,
    TelegramChannelGptContextExporter,
    TelegramChannelAiPlanningContextService,
    TelegramSystemBotConfigService,
    TelegramChannelsSupportService,
    TelegramChannelAdmissionSyncService,
    TelegramChannelAccessService,
    TelegramChannelSchemaCompatibilityService,
    TelegramChannelImportPolicyService,
    TelegramInviteAttributionService,
    TelegramInviteSnapshotStore,
    TelegramInvitePersistenceService,
    TelegramInviteHistoryService,
    TelegramInviteSyncService,
    TelegramInviteLinkRegistrationService,
    TelegramInviteLinkOperationsService,
    TelegramInviteLinkOperationWorker,
    TelegramInviteLinkMaintenanceService,
    TelegramInviteLinkCreatorService,
    TelegramManagedPostPresentationService,
    TelegramManagedPostRevisionStore,
    TelegramManagedPostEditTransportService,
    TelegramChannelFinancialReadService,
    TelegramChannelBookingReadService,
    TelegramChannelAdPricingReadService,
    TelegramChannelAudienceTrendReadService,
    TelegramChannelTrafficAttributionReadService,
    TelegramChannelTrafficAttributionService,
    TelegramChannelPerformanceHistoryService,
    TelegramChannelCatalogService,
    TelegramChannelLifecycleService,
    TelegramManagedPostGroupPresentationService,
    TelegramPostGroupsService,
    TelegramPostGroupStore,
    TelegramSystemPostGroupsService,
    TelegramManagedPostQueryService,
    TelegramManagedPostSyntheticReadService,
    TelegramManagedPostReconciliationService,
    {
      provide: 'managed-post-reconciler',
      useExisting: TelegramManagedPostReconciliationService,
    },
    TelegramManagedPostDeliveryDispatcherService,
    TelegramManagedPostRemoteSyncService,
    TelegramManagedPostRemoteLoaderService,
    TelegramRemoteScheduledPostImportService,
    TelegramPostMediaBackfillService,
    TelegramManagedPostMediaStorageService,
    TelegramManagedPostCommandService,
    TelegramManagedPostHistoryService,
    TelegramManagedPostScheduledResetService,
    TelegramManagedPostReschedulerService,
    TelegramLocalRescheduleService,
    TelegramNativeRescheduleService,
    TelegramNativeRescheduleWorker,
    TelegramRescheduleBatchService,
    TelegramRescheduleBatchWorker,
    TelegramManagedPostRecoverySnapshotService,
    TelegramManagedPostInitialNativeReconciliationService,
    TelegramManagedPostLegacyNativeIdentityService,
    TelegramManagedPostNativeCancellationReconciliationService,
    TelegramManagedPostPublicationService,
    TelegramManagedPostPublisherService,
    TelegramManagedPostDeliveryDispatcherService,
    TelegramManagedPostSendJournalService,
    TelegramManagedPostDeliveryAlertsService,
    TelegramManagedPostPremiumEmojiRepairService,
    TelegramManagedPostBulkService,
    TelegramManagedPostMoveService,
    TelegramChannelInsightsService,
    TelegramChannelImportService,
    TelegramChannelImportPreparationService,
    TelegramPrivateChannelJoinJournalService,
    TelegramChannelSyncOrchestrator,
    TelegramChannelSyncResultService,
    TelegramChannelDeepSyncService,
    TelegramChannelHistoricalSyncService,
    TelegramPostMetricsService,
    TelegramChannelWorkbookExportService,
    TelegramChannelWorkbookDataService,
    TelegramChannelWorkbookWriter,
    TelegramChannelWorkbookSheetWriter,
    TelegramBroadcastStatsService,
    TelegramChannelReadModelsService,
    TelegramChannelContentReadService,
    TelegramInviteCampaignService,
    TelegramManagedPostCalendarService,
    TelegramManagedPostDeletionService,
    TelegramManagedPostGroupBulkService,
    TelegramManagedPostLinksService,
    TelegramManagedPostImportService,
    TelegramManagedPostImportParserService,
    TelegramManagedPostLookupService,
    TelegramPostGroupSummaryReadService,
    TelegramManagedPostRemoteDeletionService,
    TelegramManagedPostRemoteDeleteExecutor,
    TelegramPostBatchReadService,
    TelegramPostBatchSummaryService,
    TelegramPostBatchStatusService,
    TelegramPostBatchClaimLeaseService,
    TelegramPostBatchCommandService,
    TelegramPostBatchImportService,
    TelegramPostBatchDispatchService,
    TelegramPostBatchDispatchOperationsService,
    TelegramPostBatchLifecycleService,
    TelegramPostBatchDueReadService,
    TelegramPostBatchPublicationRunnerService,
  ],
  exports: [
    TelegramNativeRescheduleService,
    ChannelAvatarEmojiProcessorService,
    TelegramChannelRemindersDueService,
    TelegramChannelsService,
    TelegramChannelAnalyticsService,
    TelegramChannelFinancialReadService,
    TelegramChannelAudienceTrendReadService,
    TelegramChannelTrafficAttributionService,
    TelegramPostCalendarPlannerService,
    TelegramManagedPostIdentityService,
    TelegramMtprotoClient,
    TelegramSourceAccessService,
    TelegramChannelGptContextExporter,
    TelegramChannelAccessService,
    TelegramChannelImportPolicyService,
    TelegramInviteAttributionService,
    TelegramManagedPostInitialNativeReconciliationService,
    TelegramManagedPostPublicationService,
    TelegramManagedPostMoveService,
    TelegramManagedPostBulkService,
    TelegramManagedPostCommandService,
    TelegramPostGroupsService,
    TelegramSystemPostGroupsService,
    TelegramManagedPostReconciliationService,
    TelegramManagedPostDeliveryDispatcherService,
    TelegramManagedPostRemoteSyncService,
    TelegramChannelSyncOrchestrator,
    TelegramPostMetricsService,
    TelegramPostMediaBackfillService,
    TelegramManagedPostMediaStorageService,
    TelegramManagedPostRemoteDeletionService,
    TelegramBroadcastStatsService,
    TelegramInviteLinkRegistrationService,
    TelegramInviteLinkMaintenanceService,
    TelegramPostBatchLifecycleService,
  ],
})
export class TelegramChannelsModule {}
