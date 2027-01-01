import { forwardRef, Module } from '@nestjs/common';
import { TelegramLeadRotationController } from './telegram-lead-rotation.controller';
import { TelegramLeadRotationService } from './telegram-lead-rotation.service';
import { SaleAccountVisibilityInterceptor } from './sale-account-visibility.interceptor';
import { ApplicationLogsModule } from '../../operations/application-logs/application-logs.module';
import { FinanceCategoriesModule } from '../../finance/finance-categories/finance-categories.module';
import { TelegramChannelsModule } from '../telegram-channels/telegram-channels.module';
import { TelegramChannelNetworksModule } from '../telegram-channel-networks/telegram-channel-networks.module';
import { TelegramAdSalesBulkService } from './telegram-ad-sales-bulk.service';
import { WorkspaceJobsModule } from '../../operations/workspace-jobs/workspace-jobs.module';
import { TelegramAdSalesCheckoutService } from './telegram-ad-sales-checkout.service';
import { TelegramAdSalesCheckoutAdmissionService } from './telegram-ad-sales-checkout-admission.service';
import { TelegramAdSaleCancelPublicationsJob } from './telegram-ad-sale-cancel-publications-job';
import { TelegramAdSaleJobsController } from './telegram-ad-sale-jobs.controller';
import { TelegramAdSalesCancelPublicationsAdmissionService } from './telegram-ad-sales-cancel-publications-admission.service';
import { TelegramAdSaleCheckoutJob } from './telegram-ad-sale-checkout-job';
import { TelegramAdSalesEditWorkflowService } from './telegram-ad-sales-edit-workflow.service';
import { TelegramAdSalesEditAdmissionService } from './telegram-ad-sales-edit-admission.service';
import { TelegramAdSaleEditJob } from './telegram-ad-sale-edit-job';
import { TelegramAdSalesCrmAdvertisersService } from './telegram-ad-sales-crm-advertisers.service';
import { TelegramAdSalesLeadPriceService } from './telegram-ad-sales-lead-price.service';
import { TelegramAdSalesCrmSettingsService } from './telegram-ad-sales-crm-settings.service';
import { TelegramAdSalesController } from './telegram-ad-sales.controller';
import { TelegramAdSalesCatalogController } from './telegram-ad-sales-catalog.controller';
import { TelegramAdSalesAnalyticsController } from './telegram-ad-sales-analytics.controller';
import { TelegramAdSalesCrmController } from './telegram-ad-sales-crm.controller';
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
import { TelegramAdCampaignTrackingService } from './telegram-ad-campaign-tracking.service';
import { TelegramInvitePageService } from '@api/telegram/shared/invites/telegram-invite-page.service';
import { TelegramInvitePreviewService } from '@api/telegram/shared/invites/telegram-invite-preview.service';
import { TelegramInvitePreviewLease } from '@api/telegram/shared/invites/telegram-invite-preview-lease';
import { ScheduledTaskLockService } from '../../operations/scheduled-tasks/scheduled-task-lock.service';
import { telegramInvitePreviewConfig } from '../../../config/telegram-invite-preview-config';
import { TelegramAdvertiserChannelCreativesController } from './telegram-advertiser-channel-creatives.controller';
import { TelegramAdvertiserChannelCreativesService } from './telegram-advertiser-channel-creatives.service';
import { TelegramAdvertiserChannelChoiceService } from './telegram-advertiser-channel-choice.service';
import {
  TelegramAdvertiserChannelsController,
  TelegramAdvertiserLeadPriceController,
} from './telegram-advertiser-channels.controller';
import { TelegramAdvertiserChannelsService } from './telegram-advertiser-channels.service';
import { TelegramAdvertiserLinksController } from './telegram-advertiser-links.controller';
import { TelegramAdvertiserLinksService } from './telegram-advertiser-links.service';
import { RegionalGridController } from './regional-grid.controller';
import { RegionalGridDraftService } from './regional-grid-draft.service';

@Module({
  imports: [
    WorkspaceJobsModule,
    TelegramChannelsModule,
    TelegramChannelNetworksModule,
    ApplicationLogsModule,
    FinanceCategoriesModule,
    TelegramCrmModule,
    forwardRef(() => TelegramSystemBotModule),
  ],
  controllers: [
    TelegramLeadRotationController,
    TelegramAdSalesReadController,
    TelegramAdSalesPaymentsController,
    TelegramAdSalesDraftsController,
    TelegramAdSalesCatalogController,
    TelegramAdSalesAnalyticsController,
    TelegramAdSalesCrmController,
    TelegramAdvertiserLinksController,
    RegionalGridController,
    TelegramAdvertiserChannelsController,
    TelegramAdvertiserChannelCreativesController,
    TelegramAdvertiserLeadPriceController,
    TelegramAdSalesPlacementController,
    TelegramAdSalesController,
    TelegramAdSaleJobsController,
  ],
  providers: [
    TelegramLeadRotationService,
    SaleAccountVisibilityInterceptor,
    TelegramAdCampaignTrackingService,
    TelegramAdSalesHttpAuthorizationService,
    TelegramAdSalesService,
    TelegramAdSalesWorkspaceSettingsService,
    TelegramAdSalePaymentDeletionService,
    TelegramAdSalesQuotePreviewService,
    TelegramAdSalesSaleReadService,
    TelegramAdSalesBulkService,
    TelegramAdSalesCheckoutService,
    TelegramAdSalesCheckoutAdmissionService,
    TelegramAdSaleCheckoutJob,
    TelegramAdSalesCancelPublicationsAdmissionService,
    TelegramAdSaleCancelPublicationsJob,
    TelegramAdSalesEditWorkflowService,
    TelegramAdSalesEditAdmissionService,
    TelegramAdSaleEditJob,
    TelegramAdSalesCrmAdvertisersService,
    TelegramAdSalesCrmSettingsService,
    TelegramAdSalesLegacyCrmService,
    TelegramAdSalesLeadPriceService,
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
    TelegramAdvertiserLinksService,
    RegionalGridDraftService,
    TelegramAdvertiserChannelChoiceService,
    TelegramAdvertiserChannelsService,
    TelegramAdvertiserChannelCreativesService,
    TelegramInvitePageService,
    ScheduledTaskLockService,
    {
      provide: TelegramInvitePreviewService,
      inject: [ScheduledTaskLockService],
      useFactory: (locks: ScheduledTaskLockService) => {
        const config = telegramInvitePreviewConfig();
        return new TelegramInvitePreviewService(
          (workspaceId) =>
            Promise.resolve(
              workspaceId && config?.workspaces.has(workspaceId)
                ? config.credentials
                : null,
            ),
          new TelegramInvitePreviewLease(locks),
          'dedicated',
        );
      },
    },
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
