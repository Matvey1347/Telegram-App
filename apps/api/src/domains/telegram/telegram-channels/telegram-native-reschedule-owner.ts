import type {
  Prisma,
  TelegramManagedPost,
  TelegramManagedPostNativeRescheduleOperation,
} from '@prisma/client';
import type { TelegramNativeScheduleCheckpoint } from '@api/telegram/shared/mtproto/telegram-native-schedule-lineage';
import type { AdPlacementRescheduleOwner } from './telegram-managed-post-rescheduler-repair';

export const AD_PLACEMENT_NATIVE_RESCHEDULE = Symbol(
  'AD_PLACEMENT_NATIVE_RESCHEDULE',
);
export const CROSS_PROMOTION_NATIVE_RESCHEDULE = Symbol(
  'CROSS_PROMOTION_NATIVE_RESCHEDULE',
);
export type NativePromotionAdmissionBinding = {
  vpOperationId: string;
  vpPublicationId: string;
};

export type NativePlacementRescheduleInput = AdPlacementRescheduleOwner & {
  expectedPlacementRevision: Date;
  originalPlacementScheduledAt: Date;
};
export type NativePlacementAdmission = {
  workspaceId: string;
  actorUserId: string;
  channelId: string;
  postId: string;
  originalScheduledAt: Date;
  scheduledAt: Date;
  expectedRevision: Date;
  sourceId: string;
  oldMessageIds: string[];
  telegramChatId: string;
  telegramUserId: string;
};
export type NativePlacementAdmissionBinding = NativePlacementRescheduleInput & {
  prepare(
    tx: Prisma.TransactionClient,
    context: NativePlacementAdmission,
  ): Promise<{
    priorNativeScheduleOperationId: string | null;
    replacementNativeScheduleOperationId: string;
  }>;
};
export interface NativePlacementReschedulePort {
  assertBeforeMutation(
    tx: Prisma.TransactionClient,
    row: TelegramManagedPostNativeRescheduleOperation,
  ): Promise<void>;
  captureDispatch(
    tx: Prisma.TransactionClient,
    row: TelegramManagedPostNativeRescheduleOperation,
    checkpoint?: TelegramNativeScheduleCheckpoint,
  ): Promise<void>;
  projectAcknowledgement(
    tx: Prisma.TransactionClient,
    row: TelegramManagedPostNativeRescheduleOperation,
    post: TelegramManagedPost,
  ): Promise<Date>;
  projectPublishedAcknowledgement?(
    tx: Prisma.TransactionClient,
    row: TelegramManagedPostNativeRescheduleOperation,
    post: TelegramManagedPost,
  ): Promise<Date>;
  publishWake(): void;
}
