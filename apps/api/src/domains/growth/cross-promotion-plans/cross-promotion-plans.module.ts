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
import { CrossPromotionNativeRescheduleService } from './cross-promotion-native-reschedule.service';
import { CrossPromotionNativeRescheduleController } from './cross-promotion-native-reschedule.controller';
import { CrossPromotionNativeReschedulePort } from './cross-promotion-native-reschedule.port';
import { CROSS_PROMOTION_NATIVE_RESCHEDULE } from '../../telegram/telegram-channels/telegram-native-reschedule-owner';
import { CrossPromotionLegacyMutationService } from './cross-promotion-legacy-mutation.service';
import { CrossPromotionDirectWorker } from './cross-promotion-direct-worker.service';

@Module({
  imports: [TelegramChannelsModule, forwardRef(() => TelegramSystemBotModule)],
  controllers: [
    CrossPromotionPlansController,
    CrossPromotionDirectOperationsController,
    CrossPromotionLocalRescheduleController,
    CrossPromotionNativeRescheduleController,
  ],
  providers: [
    CrossPromotionPlansService,
    CrossPromotionPlanReadService,
    CrossPromotionPlanSchedulingService,
    CrossPromotionDirectDraftService,
    CrossPromotionDirectOperationsService,
    CrossPromotionLocalRescheduleService,
    CrossPromotionNativeRescheduleService,
    CrossPromotionLegacyMutationService,
    CrossPromotionNativeReschedulePort,
    {
      provide: CROSS_PROMOTION_NATIVE_RESCHEDULE,
      useExisting: CrossPromotionNativeReschedulePort,
    },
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
