import { forwardRef, Module } from '@nestjs/common';
import { FinanceCategoriesModule } from '../../finance/finance-categories/finance-categories.module';
import { TelegramChannelsModule } from '../../telegram/telegram-channels/telegram-channels.module';
import { AdCampaignAnalyticsService } from './ad-campaign-analytics.service';
import { AdCampaignAdmissionAnalyticsService } from './ad-campaign-admission-analytics.service';
import { AdCampaignAdmissionBackfillService } from './ad-campaign-admission-backfill.service';
import { AdCampaignsController } from './ad-campaigns.controller';
import { AdCampaignsService } from './ad-campaigns.service';
import { AdCampaignListReadService } from './ad-campaign-list-read.service';
import { GrowthInviteLinkReservationService } from '../invite-link-reservation.service';
import { AdCampaignRetentionService } from './ad-campaign-retention.service';
import { AdCampaignInviteWindowsService } from './ad-campaign-invite-windows.service';

import { AdPlacementObservationService } from './ad-placement-observation.service';
import { AdPlacementCollectionService } from './ad-placement-collection.service';
import { AdPlacementAutoCheckService } from './ad-placement-auto-check.service';
import { AdPlacementPlanController } from './ad-placement-plan.controller';
import { AiModule } from '../../operations/ai/ai.module';
import { AdCampaignFunnelExplanationService } from './ad-campaign-funnel-explanation.service';

@Module({
  imports: [FinanceCategoriesModule, forwardRef(() => TelegramChannelsModule), AiModule],
  controllers: [AdCampaignsController, AdPlacementPlanController],
  providers: [
    AdCampaignsService,
    AdCampaignInviteWindowsService,
    AdCampaignRetentionService,
    AdCampaignListReadService,
    AdCampaignFunnelExplanationService,
    AdCampaignAnalyticsService,
    AdCampaignAdmissionAnalyticsService,
    AdCampaignAdmissionBackfillService,
    GrowthInviteLinkReservationService,
    AdPlacementObservationService,
    AdPlacementCollectionService,
    AdPlacementAutoCheckService,
  ],
  exports: [
    AdPlacementAutoCheckService,
    AdPlacementObservationService,
    AdCampaignsService,
    AdCampaignAnalyticsService,
    AdCampaignAdmissionAnalyticsService,
    AdCampaignAdmissionBackfillService,
  ],
})
export class AdCampaignsModule {}
