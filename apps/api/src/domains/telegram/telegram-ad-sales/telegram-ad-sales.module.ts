import { forwardRef, Module } from '@nestjs/common';
import { ApplicationLogsModule } from '../../operations/application-logs/application-logs.module';
import { FinanceCategoriesModule } from '../../finance/finance-categories/finance-categories.module';
import { TelegramChannelsModule } from '../telegram-channels/telegram-channels.module';
import { TelegramChannelNetworksModule } from '../telegram-channel-networks/telegram-channel-networks.module';
import { TelegramAdSalesBulkService } from './telegram-ad-sales-bulk.service';
import { WorkspaceJobsModule } from '../../operations/workspace-jobs/workspace-jobs.module';
import { TelegramAdSalesCheckoutService } from './telegram-ad-sales-checkout.service';
import { TelegramAdSalesCheckoutAdmissionService } from './telegram-ad-sales-checkout-admission.service';
import { TelegramAdSaleCheckoutJob } from './telegram-ad-sale-checkout-job';
import { TelegramAdSalesEditWorkflowService } from './telegram-ad-sales-edit-workflow.service';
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
import { reservePreviewSession } from '@api/telegram/shared/mtproto/telegram-preview-session-guard';
import { TelegramCrmAccountSessionService } from '../telegram-crm/telegram-crm-account-session.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { TokenEncryptionService } from '../../../common/security/token-encryption.service';
import { preparePreviewAccount } from './telegram-preview-account-config';
import {
  telegramInvitePreviewAccount,
  telegramInvitePreviewWorkspaces,
} from '../../../config/telegram-invite-preview-config';
import { TelegramAdvertiserChannelChoiceService } from './telegram-advertiser-channel-choice.service';
import {
  TelegramAdvertiserChannelsController,
  TelegramAdvertiserLeadPriceController,
} from './telegram-advertiser-channels.controller';
import { TelegramAdvertiserChannelsService } from './telegram-advertiser-channels.service';
import { TelegramAdvertiserLinksController } from './telegram-advertiser-links.controller';
import { TelegramAdvertiserLinksService } from './telegram-advertiser-links.service';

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
    TelegramAdSalesReadController,
    TelegramAdSalesPaymentsController,
    TelegramAdSalesDraftsController,
    TelegramAdSalesCatalogController,
    TelegramAdSalesAnalyticsController,
    TelegramAdSalesCrmController,
    TelegramAdvertiserLinksController,
    TelegramAdvertiserChannelsController,
    TelegramAdvertiserLeadPriceController,
    TelegramAdSalesPlacementController,
    TelegramAdSalesController,
  ],
  providers: [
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
    TelegramAdSalesEditWorkflowService,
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
    TelegramAdvertiserChannelChoiceService,
    TelegramAdvertiserChannelsService,
    TelegramInvitePageService,
    ScheduledTaskLockService,
    {
      provide: TelegramInvitePreviewService,
      inject: [
        TelegramCrmAccountSessionService,
        ScheduledTaskLockService,
        PrismaService,
        TokenEncryptionService,
      ],
      useFactory: async (
        accounts: TelegramCrmAccountSessionService,
        locks: ScheduledTaskLockService,
        prisma: PrismaService,
        encryption: TokenEncryptionService,
      ) => {
        const accountId = telegramInvitePreviewAccount();
        const workspaces = telegramInvitePreviewWorkspaces();
        let resolver: Awaited<ReturnType<typeof preparePreviewAccount>> = null;
        if (accountId && workspaces.size) {
          try {
            const prepared = await preparePreviewAccount(
              accountId,
              accounts,
              prisma,
              encryption,
            );
            const initial = await prepared?.();
            if (prepared && initial) {
              await reservePreviewSession(initial.session);
              resolver = prepared;
            }
          } catch {
            // Without a reserved key, previews remain disabled.
          }
        }
        return new TelegramInvitePreviewService(
          async (workspaceId) => {
            if (
              !resolver ||
              !accountId ||
              !workspaceId ||
              !workspaces.has(workspaceId)
            )
              return null;
            return resolver();
          },
          new TelegramInvitePreviewLease(locks),
          accountId ?? '',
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
