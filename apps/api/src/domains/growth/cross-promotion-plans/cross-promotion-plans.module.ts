import { forwardRef, Module } from '@nestjs/common';
import { CrossPromotionPlansController } from './cross-promotion-plans.controller';
import { CrossPromotionPlansService } from './cross-promotion-plans.service';
import { CrossPromotionPlanReadService } from './cross-promotion-plan-read.service';
import { CrossPromotionPlanSchedulingService } from './cross-promotion-plan-scheduling.service';
import { CrossPromotionDirectDraftService } from './cross-promotion-direct-draft.service';
import { TelegramChannelsModule } from '../../telegram/telegram-channels/telegram-channels.module';
import { CrossPromotionPlanLifecycleService } from './cross-promotion-plan-lifecycle.service';
import { TelegramSystemBotModule } from '../../telegram/telegram-system-bot/telegram-system-bot.module';
import { CrossPromotionPlanBotNotificationService } from './cross-promotion-plan-bot-notification.service';
import { CrossPromotionPlanDraftService } from './cross-promotion-plan-draft.service';
import { CrossPromotionPublicationPostResolverService } from './cross-promotion-publication-post-resolver.service';
import { CrossPromotionDirectOperationsController } from './cross-promotion-direct-operations.controller';
import { CrossPromotionDirectOperationsService } from './cross-promotion-direct-operations.service';
import { CrossPromotionDirectStageRunner } from './cross-promotion-direct-stage-runner.service';
import { CrossPromotionLocalRescheduleController } from './cross-promotion-local-reschedule.controller';
import { CrossPromotionLocalRescheduleService } from './cross-promotion-local-reschedule.service';
import { CrossPromotionDirectWorker } from './cross-promotion-direct-worker.service';

@Module({
  imports: [TelegramChannelsModule, forwardRef(() => TelegramSystemBotModule)],
  controllers: [
    CrossPromotionPlansController,
    CrossPromotionDirectOperationsController,
    CrossPromotionLocalRescheduleController,
  ],
  providers: [
    CrossPromotionPlansService,
    CrossPromotionPlanReadService,
    CrossPromotionPlanSchedulingService,
    CrossPromotionDirectDraftService,
    CrossPromotionDirectOperationsService,
    CrossPromotionLocalRescheduleService,
    CrossPromotionDirectStageRunner,
    CrossPromotionDirectWorker,
    CrossPromotionPlanLifecycleService,
    CrossPromotionPlanBotNotificationService,
    CrossPromotionPlanDraftService,
    CrossPromotionPublicationPostResolverService,
  ],
  exports: [CrossPromotionPlanLifecycleService],
})
export class CrossPromotionPlansModule {}
