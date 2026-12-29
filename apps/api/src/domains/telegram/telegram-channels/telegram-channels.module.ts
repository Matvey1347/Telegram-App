import { TelegramPublicationSummaryController } from './telegram-publication-summary.controller';
import { TelegramPublicationSummaryService } from './telegram-publication-summary.service';
import { TelegramAiPostingAnalyticsService } from './telegram-ai-posting-analytics.service';
import { TelegramAiPostingAutopilotSettingsService } from './telegram-ai-posting-autopilot-settings.service';
import { TelegramAiPostingAutopilotChannelService } from './telegram-ai-posting-autopilot-channel.service';
import { TelegramAiPostingAutopilotService } from './telegram-ai-posting-autopilot.service';
import { TelegramAiPostingAutopilotRetentionService } from './telegram-ai-posting-autopilot-retention.service';
import { TelegramAiPostingAutopilotController } from './telegram-ai-posting-autopilot.controller';
import { TelegramAiPostingBackgroundRunService } from './telegram-ai-posting-background-run.service';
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
import { TelegramOverduePostAlertService } from './telegram-overdue-post-alert.service';
import { TelegramPublisherRightsPrecheckService } from './telegram-publisher-rights-precheck.service';
import { TelegramPublisherRightsPrecheckState } from './telegram-publisher-rights-precheck.state';
import { TelegramChannelPublicationCheckDueService } from './telegram-channel-publication-check-due.service';
import { TelegramChannelAdAnalysesController } from './telegram-channel-ad-analyses.controller';
import { TelegramChannelsController } from './telegram-channels.controller';
import { TelegramChannelPostGroupsController } from './telegram-channel-post-groups.controller';
import { TelegramChannelPublishersController } from './telegram-channel-publishers.controller';
import { TelegramChannelPublishersService } from './telegram-channel-publishers.service';
import { TelegramAiPostingController } from './telegram-ai-posting.controller';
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
import { TelegramBotInviteCountersService } from './telegram-bot-invite-counters.service';
import { TelegramBotInviteCreatorService } from './telegram-bot-invite-creator.service';
import { TelegramBroadcastStatsService } from './telegram-broadcast-stats.service';
import { TelegramChannelAdmissionSyncService } from './telegram-channel-admission-sync.service';
import { TelegramChannelAccessService } from './telegram-channel-access.service';
import { TelegramChannelCatalogService } from './telegram-channel-catalog.service';
import { TelegramChannelCatalogListService } from './telegram-channel-catalog-list.service';
import { TelegramChannelFinancialReadService } from './telegram-channel-financial-read.service';
import { TelegramChannelBookingReadService } from './telegram-channel-booking-read.service';
import { TelegramChannelAdPricingReadService } from './telegram-channel-ad-pricing-read.service';
import { TelegramChannelAudienceTrendReadService } from './telegram-channel-audience-trend-read.service';
import { TelegramChannelPeriodComparisonReadService } from './telegram-channel-period-comparison-read.service';
import { TelegramChannelPerformanceHistoryService } from './telegram-channel-performance-history.service';
import { TelegramChannelHistoricalSyncService } from './telegram-channel-historical-sync.service';
import { TelegramChannelImportPolicyService } from './telegram-channel-import-policy.service';
import { TelegramChannelImportService } from './telegram-channel-import.service';
import { TelegramChannelImportPreparationService } from './telegram-channel-import-preparation.service';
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
import { TelegramInviteMembershipService } from './telegram-invite-membership.service';
import { TelegramInviteSyncService } from './telegram-invite-sync.service';
import { TelegramInviteLinkRegistrationService } from './telegram-invite-link-registration.service';
import { TelegramInviteLinkMaintenanceService } from './telegram-invite-link-maintenance.service';
import { TelegramInviteLinkCreatorService } from '@api/telegram/shared/invites/telegram-invite-link-creator.service';
import { WorkspaceJobsModule } from '../../operations/workspace-jobs/workspace-jobs.module';
import { TelegramChannelPostJobsController } from './telegram-channel-post-jobs.controller';
import { TelegramPostScheduleBatchAdmissionService } from './telegram-post-schedule-batch-admission.service';
import { TelegramChannelRescheduleAdmissionService } from './telegram-channel-reschedule-admission.service';
import { TelegramChannelRescheduleJob } from './telegram-channel-reschedule-job';
import { TelegramChannelSyncAdmissionService } from './telegram-channel-sync-admission.service';
import { TelegramChannelSyncJob } from './telegram-channel-sync-job';
import { TelegramChannelSyncJobsController } from './telegram-channel-sync-jobs.controller';
import { TelegramUnifiedImportAdmissionService } from './telegram-unified-import-admission.service';
import { TelegramUnifiedImportJob } from './telegram-unified-import-job';
import { TelegramFileImportAdmissionService } from './telegram-file-import-admission.service';
import { TelegramFileImportJob } from './telegram-file-import-job';
import { TelegramPostsActionAdmissionService } from './telegram-posts-action-admission.service';
import { TelegramPostsActionJob } from './telegram-posts-action-job';
import { TelegramPostScheduleBatchJob } from './telegram-post-schedule-batch-job';
import { TelegramManagedPostBulkService } from './telegram-managed-post-bulk.service';
import { TelegramManagedPostCommandService } from './telegram-managed-post-command.service';
import { TelegramManagedPostEditTransportService } from './telegram-managed-post-edit-transport.service';
import { TelegramManagedPostGroupPresentationService } from './telegram-managed-post-group-presentation.service';
import { TelegramManagedPostHistoryService } from './telegram-managed-post-history.service';
import { TelegramManagedPostMoveService } from './telegram-managed-post-move.service';
import { TelegramManagedPostPresentationService } from './telegram-managed-post-presentation.service';
import { TelegramEndingLinkCheckService } from './telegram-ending-link-check.service';
import { TelegramManagedPostBrandingService } from './telegram-managed-post-branding.service';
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
import {
  TELEGRAM_LEGACY_WITHDRAWAL_APPROVALS,
  telegramLegacyWithdrawalApprovals,
} from '../../../config/telegram-legacy-withdrawal-config';
import { TelegramLegacyWithdrawalController } from './telegram-legacy-withdrawal.controller';
import { TelegramExpiredNativeDuplicateService } from './telegram-expired-native-duplicate.service';
import { TelegramMissingNativeDuplicateService } from './telegram-missing-native-duplicate.service';
import { TelegramLegacyWithdrawalService } from './telegram-legacy-withdrawal.service';
import { TelegramManagedPostRecoveryController } from './telegram-managed-post-recovery.controller';
import { TelegramMissingFutureRecoveryController } from './telegram-missing-future-recovery.controller';
import { TelegramMissingFutureRecoveryService } from './telegram-missing-future-recovery';
import { TelegramManagedPostScheduledResetService } from './telegram-managed-post-scheduled-reset.service';
import { TelegramManagedPostReschedulerService } from './telegram-managed-post-rescheduler.service';
import { TelegramManagedPostRecoverySnapshotService } from './telegram-managed-post-recovery-snapshot.service';
import { TelegramPostCalendarPlannerController } from './telegram-post-calendar-planner.controller';
import { TelegramChannelBoundedReadsController } from './telegram-channel-bounded-reads.controller';
import { TelegramManagedPostLookupService } from './telegram-managed-post-lookup.service';
import { TelegramPostGroupSummaryReadService } from './telegram-post-group-summary-read.service';
import { TelegramManagedPostRemoteDeletionService } from './telegram-managed-post-remote-deletion.service';
import { TelegramManagedPostScheduleIntentService } from './telegram-managed-post-schedule-intent.service';
import { TelegramManagedPostMoveRequestService } from './telegram-managed-post-move-request.service';
import { TelegramManagedPostRemoteDeleteExecutor } from './telegram-managed-post-remote-delete-executor.service';
import { TelegramManagedPostMediaController } from './telegram-managed-post-media.controller';
import { TelegramChannelInviteLinkRegistrationController } from './telegram-channel-invite-link-registration.controller';
import { TelegramChannelImportController } from './telegram-channel-import.controller';
import { TelegramPostBatchesController } from './telegram-post-batches.controller';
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
    WorkspaceJobsModule,
  ],
  controllers: [
    TelegramChannelPostJobsController,
    TelegramChannelSyncJobsController,
    TelegramProductionRecoveryTransportController,
    TelegramOperatorContractController,
    ChannelAvatarEmojiController,
    TelegramChannelPostGroupsController,
    TelegramChannelPublishersController,
    TelegramChannelAdAnalysesController,
    TelegramChannelsController,
    TelegramAiPostingController,
    TelegramAiPostingAutopilotController,
    TelegramAiPostingRhythmController,
    TelegramChannelRemindersController,
    TelegramPublicationSchedulesController,
    TelegramChannelPublicationScheduleController,
    TelegramContentHypothesesController,
    TelegramUnifiedImportController,
    TelegramManagedPostRecoveryController,
    TelegramMissingFutureRecoveryController,
    TelegramLegacyWithdrawalController,
    TelegramPostCalendarPlannerController,
    TelegramChannelBoundedReadsController,
    TelegramPublicationSummaryController,
    TelegramManagedPostMediaController,
    TelegramChannelInviteLinkRegistrationController,
    TelegramChannelImportController,
    TelegramPostBatchesController,
  ],
  providers: [
    TelegramChannelPublishersService,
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
    TelegramAiPostingGeneratorService,
    TelegramAiPostingBackgroundRunService,
    TelegramAiPostingAutopilotService,
    TelegramAiPostingAutopilotRetentionService,
    TelegramAiPostingAutopilotChannelService,
    TelegramAiPostingAutopilotSettingsService,
    TelegramAiPostingAnalyticsService,
    TelegramPublicationSummaryService,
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
    TelegramOverduePostAlertService,
    TelegramPublisherRightsPrecheckService,
    TelegramPublisherRightsPrecheckState,
    TelegramChannelPublicationCheckDueService,
    TelegramPublicationSchedulesService,
    TelegramContentHypothesesService,
    TelegramUnifiedImportService,
    TelegramChannelAnalyticsService,
    TelegramPostCalendarPlannerService,
    TelegramManagedPostIdentityService,
    TelegramMtprotoClient,
    TelegramSourceAccessService,
    TelegramBotApiClient,
    TelegramChannelGptContextExporter,
    TelegramChannelAiPlanningContextService,
    TelegramSystemBotConfigService,
    TelegramBotInviteCountersService,
    TelegramBotInviteCreatorService,
    TelegramChannelsSupportService,
    TelegramChannelAdmissionSyncService,
    TelegramChannelAccessService,
    TelegramChannelSchemaCompatibilityService,
    TelegramChannelImportPolicyService,
    TelegramInviteAttributionService,
    TelegramInviteSnapshotStore,
    TelegramInviteMembershipService,
    TelegramInvitePersistenceService,
    TelegramInviteHistoryService,
    TelegramInviteSyncService,
    TelegramInviteLinkRegistrationService,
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
    TelegramChannelPeriodComparisonReadService,
    TelegramChannelCatalogService,
    TelegramChannelCatalogListService,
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
    TelegramManagedPostRecoverySnapshotService,
    TelegramMissingFutureRecoveryService,
    TelegramLegacyWithdrawalService,
    TelegramExpiredNativeDuplicateService,
    TelegramMissingNativeDuplicateService,
    {
      provide: TELEGRAM_LEGACY_WITHDRAWAL_APPROVALS,
      useFactory: () => telegramLegacyWithdrawalApprovals(),
    },
    TelegramManagedPostBrandingService,
    TelegramEndingLinkCheckService,
    TelegramManagedPostPublicationService,
    TelegramManagedPostPublisherService,
    TelegramManagedPostDeliveryDispatcherService,
    TelegramManagedPostSendJournalService,
    TelegramManagedPostDeliveryAlertsService,
    TelegramManagedPostPremiumEmojiRepairService,
    TelegramPostScheduleBatchJob,
    TelegramPostsActionJob,
    TelegramFileImportJob,
    TelegramFileImportAdmissionService,
    TelegramPostsActionAdmissionService,
    TelegramUnifiedImportJob,
    TelegramUnifiedImportAdmissionService,
    TelegramPostScheduleBatchAdmissionService,
    TelegramChannelRescheduleJob,
    TelegramChannelRescheduleAdmissionService,
    TelegramChannelSyncJob,
    TelegramChannelSyncAdmissionService,
    TelegramManagedPostBulkService,
    TelegramManagedPostMoveService,
    TelegramChannelInsightsService,
    TelegramChannelImportService,
    TelegramChannelImportPreparationService,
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
    TelegramManagedPostScheduleIntentService,
    TelegramManagedPostMoveRequestService,
    TelegramManagedPostRemoteDeleteExecutor,
    TelegramPostBatchReadService,
    TelegramPostBatchSummaryService,
    TelegramPostBatchStatusService,
    TelegramPostBatchClaimLeaseService,
    TelegramPostBatchCommandService,
    TelegramPostBatchImportService,
    TelegramPostBatchDispatchService,
    TelegramPostBatchLifecycleService,
    TelegramPostBatchDueReadService,
    TelegramPostBatchPublicationRunnerService,
  ],
  exports: [
    TelegramManagedPostPresentationService,
    TelegramBotInviteCreatorService,
    TelegramAiPostingContentModelService,
    TelegramInviteMembershipService,
    TelegramChannelsSupportService,
    ChannelAvatarEmojiProcessorService,
    TelegramChannelRemindersDueService,
    TelegramOverduePostAlertService,
    TelegramPublisherRightsPrecheckService,
    TelegramChannelPublicationCheckDueService,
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
    TelegramManagedPostScheduleIntentService,
    TelegramManagedPostMoveRequestService,
    TelegramBroadcastStatsService,
    TelegramInviteLinkRegistrationService,
    TelegramInviteLinkMaintenanceService,
    TelegramPostBatchLifecycleService,
  ],
})
export class TelegramChannelsModule {}
