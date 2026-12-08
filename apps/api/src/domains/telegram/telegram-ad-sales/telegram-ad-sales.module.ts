import { TelegramAdSaleNativeReschedulePort } from './telegram-ad-sale-native-reschedule.port';
import { TelegramAdSaleNativeRescheduleController } from './telegram-ad-sale-native-reschedule.controller';
import { AD_PLACEMENT_NATIVE_RESCHEDULE } from '../telegram-channels/telegram-native-reschedule-owner';
import { TelegramAdSalesLocalEditReceiptController } from './telegram-ad-sales-local-edit-receipt.controller';
import { TelegramAdSalesLocalEditReceiptService } from './telegram-ad-sales-local-edit-receipt.service';
import { TelegramAdSalesPriceBatchAdmissionService } from './telegram-ad-sales-price-batch-admission.service';
import { TelegramAdSalesPriceBatchController } from './telegram-ad-sales-price-batch.controller';
import { TelegramAdSalesPriceBatchWorker } from './telegram-ad-sales-price-batch-worker.service';
import { TelegramAdSalesNativePublicationNotificationWorker } from './telegram-ad-sales-native-publication-notification-worker.service';
import { TelegramAdSalesNativePublicationController } from './telegram-ad-sales-native-publication.controller';
import { TelegramAdSalesNativePublicationWorker } from './telegram-ad-sales-native-publication-worker.service';
import { TelegramAdSalesPlacementNativePublicationService } from './telegram-ad-sales-placement-native-publication.service';
import { forwardRef, Module } from '@nestjs/common';
import { ApplicationLogsModule } from '../../operations/application-logs/application-logs.module';
import { FinanceCategoriesModule } from '../../finance/finance-categories/finance-categories.module';
import { TelegramChannelsModule } from '../telegram-channels/telegram-channels.module';
import { TelegramChannelNetworksModule } from '../telegram-channel-networks/telegram-channel-networks.module';
import { TelegramAdSalesBulkService } from './telegram-ad-sales-bulk.service';
import { TelegramAdSalesCheckoutService } from './telegram-ad-sales-checkout.service';
import { TelegramAdSalesCheckoutOperationsController } from './telegram-ad-sales-checkout-operations.controller';
import { TelegramAdSalesCheckoutOperationsService } from './telegram-ad-sales-checkout-operations.service';
import { TelegramAdSalesCheckoutWorker } from './telegram-ad-sales-checkout-worker.service';
import { TelegramAdSalesEditWorkflowService } from './telegram-ad-sales-edit-workflow.service';
import { TelegramAdSalesCrmAdvertisersService } from './telegram-ad-sales-crm-advertisers.service';
import { TelegramAdSalesCrmSettingsService } from './telegram-ad-sales-crm-settings.service';
import { TelegramAdSalesController } from './telegram-ad-sales.controller';
import { TelegramAdSalesCatalogController } from './telegram-ad-sales-catalog.controller';
import { TelegramAdSalesAnalyticsController } from './telegram-ad-sales-analytics.controller';
import { TelegramAdSalesCrmController } from './telegram-ad-sales-crm.controller';
import { TelegramAdSalesPlacementDraftScheduleController } from './telegram-ad-sales-placement-draft-schedule.controller';
import { TelegramAdSalesPlacementDraftScheduleAdmissionService } from './telegram-ad-sales-placement-draft-schedule-admission.service';
import { TelegramAdSalesPlacementDraftScheduleWorker } from './telegram-ad-sales-placement-draft-schedule-worker.service';
import { TelegramAdSalesPlacementEditReceiptsController } from './telegram-ad-sales-placement-edit-receipts.controller';
import { TelegramAdSalesPlacementEditReceiptsService } from './telegram-ad-sales-placement-edit-receipts.service';
import { TelegramAdSalesPlacementController } from './telegram-ad-sales-placement.controller';
import { TelegramAdSalesReadController } from './telegram-ad-sales-read.controller';
import { TelegramAdSalesPaymentsController } from './telegram-ad-sales-payments.controller';
import { TelegramAdSalesService } from './telegram-ad-sales.service';
import { TelegramAdSalesQuotePreviewService } from './telegram-ad-sales-quote-preview.service';
import { TelegramAdSalesSaleReadService } from './telegram-ad-sales-sale-read.service';
import { TelegramAdPlacementLifecycleService } from './telegram-ad-placement-lifecycle.service';
import { TelegramAdSalesBotCommandService } from './telegram-ad-sales-bot-command.service';
import { TelegramAdSalesBotCommandExecutorService } from './telegram-ad-sales-bot-command-executor.service';
import { TelegramAdSalesBotDeletionPreflightService } from './telegram-ad-sales-bot-deletion-preflight.service';
import { TelegramAdSalesBotExistingPlacementService } from './telegram-ad-sales-bot-existing-placement.service';
import { TelegramAdSalesBotReservationService } from './telegram-ad-sales-bot-reservation.service';
import { TelegramAdSalesBotTargetsService } from './telegram-ad-sales-bot-targets.service';
import { TelegramBotApiClient } from '@api/telegram/shared/bot/telegram-bot-api.client';
import { TelegramAdSalesPlacementOptionsService } from './telegram-ad-sales-placement-options.service';
import { TelegramAdvertiserCheckoutResolverService } from './telegram-advertiser-checkout-resolver.service';
import { TelegramCrmModule } from '../telegram-crm/telegram-crm.module';
import { TelegramAdSalesLegacyCrmService } from './telegram-ad-sales-legacy-crm.service';
import { TelegramAdSalePaymentDeletionService } from './telegram-ad-sale-payment-deletion.service';
import { TelegramAdSalesWorkspaceSettingsService } from './telegram-ad-sales-workspace-settings.service';
import { TelegramSystemBotModule } from '../telegram-system-bot/telegram-system-bot.module';
import { TelegramAdSaleBotNotificationService } from './telegram-ad-sale-bot-notification.service';
import { TelegramAdSalesDraftsService } from './telegram-ad-sales-drafts.service';
import { TelegramAdSalesDraftsController } from './telegram-ad-sales-drafts.controller';

import { TelegramAdSalesHttpAuthorizationService } from './telegram-ad-sales-http-authorization.service';

@Module({
  imports: [
    TelegramChannelsModule,
    TelegramChannelNetworksModule,
    ApplicationLogsModule,
    FinanceCategoriesModule,
    TelegramCrmModule,
    forwardRef(() => TelegramSystemBotModule),
  ],
  controllers: [
    TelegramAdSaleNativeRescheduleController,
    TelegramAdSalesCheckoutOperationsController,
    TelegramAdSalesReadController,
    TelegramAdSalesPaymentsController,
    TelegramAdSalesDraftsController,
    TelegramAdSalesCatalogController,
    TelegramAdSalesAnalyticsController,
    TelegramAdSalesCrmController,
    TelegramAdSalesPlacementEditReceiptsController,
    TelegramAdSalesPriceBatchController,
    TelegramAdSalesLocalEditReceiptController,
    TelegramAdSalesPlacementDraftScheduleController,
    TelegramAdSalesNativePublicationController,
    TelegramAdSalesPlacementController,
    TelegramAdSalesController,
  ],
  providers: [
    TelegramAdSaleNativeReschedulePort,
    { provide: AD_PLACEMENT_NATIVE_RESCHEDULE, useExisting: TelegramAdSaleNativeReschedulePort },
    TelegramAdSalesHttpAuthorizationService,
    TelegramAdSalesPlacementEditReceiptsService,
    TelegramAdSalesPriceBatchAdmissionService,
    TelegramAdSalesLocalEditReceiptService,
    TelegramAdSalesPriceBatchWorker,
    TelegramAdSalesPlacementDraftScheduleAdmissionService,
    TelegramAdSalesPlacementNativePublicationService,
    TelegramAdSalesNativePublicationWorker,
    TelegramAdSalesNativePublicationNotificationWorker,
    TelegramAdSalesPlacementDraftScheduleWorker,
    TelegramAdSalesService,
    TelegramAdSalesWorkspaceSettingsService,
    TelegramAdSalePaymentDeletionService,
    TelegramAdSalesQuotePreviewService,
    TelegramAdSalesSaleReadService,
    TelegramAdSalesBulkService,
    TelegramAdSalesCheckoutService,
    TelegramAdSalesCheckoutOperationsService,
    TelegramAdSalesCheckoutWorker,
    TelegramAdSalesEditWorkflowService,
    TelegramAdSalesCrmAdvertisersService,
    TelegramAdSalesCrmSettingsService,
    TelegramAdSalesLegacyCrmService,
    TelegramAdPlacementLifecycleService,
    TelegramAdSalesBotCommandService,
    TelegramAdSalesBotCommandExecutorService,
    TelegramAdSalesBotDeletionPreflightService,
    TelegramAdSalesBotExistingPlacementService,
    TelegramAdSalesBotReservationService,
    TelegramAdSalesBotTargetsService,
    TelegramAdSalesPlacementOptionsService,
    TelegramAdvertiserCheckoutResolverService,
    TelegramBotApiClient,
    TelegramAdSaleBotNotificationService,
    TelegramAdSalesDraftsService,
  ],
  exports: [
    TelegramAdSalesService,
    TelegramAdPlacementLifecycleService,
    TelegramAdSalesBotCommandService,
    TelegramAdSalesBotTargetsService,
    TelegramAdSalesPlacementOptionsService,
  ],
})
export class TelegramAdSalesModule {}
