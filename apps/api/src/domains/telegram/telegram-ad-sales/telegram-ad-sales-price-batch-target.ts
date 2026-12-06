import { Prisma, type TelegramAdSale } from '@prisma/client';
import { managedPostSendPayloadHash } from '../telegram-channels/telegram-managed-post-send-journal.service';

export const priceBatchTargetSelect = {
  id: true,
  workspaceId: true,
  telegramAdSaleId: true,
  telegramChannelId: true,
  telegramAdProductId: true,
  telegramChannelNetworkId: true,
  inventoryOpportunityKey: true,
  pricingSnapshotId: true,
  status: true,
  scheduledAt: true,
  scheduledManagedAt: true,
  timezone: true,
  pricingMode: true,
  expectedViews: true,
  quotedCpm: true,
  recommendedPrice: true,
  minimumPrice: true,
  agreedPrice: true,
  currency: true,
  topDurationMinutesSnapshot: true,
  feedDurationHoursSnapshot: true,
  deleteAfterHoursSnapshot: true,
  isPermanentSnapshot: true,
  manualPriceReason: true,
  managedPostId: true,
  telegramPostId: true,
  attachmentIdempotencyKey: true,
  publishedAt: true,
  deletedAt: true,
  completedAt: true,
  plannedDeleteAt: true,
  updatedAt: true,
  managedPost: {
    select: {
      id: true,
      workspaceId: true,
      telegramChannelId: true,
      status: true,
      scheduledAt: true,
      publishedAt: true,
      nativeScheduleLineageRequired: true,
      nativeSchedulePublicationVerifiedAt: true,
    },
  },
} satisfies Prisma.TelegramAdSalePlacementSelect;

export type PriceBatchTarget = Prisma.TelegramAdSalePlacementGetPayload<{
  select: typeof priceBatchTargetSelect;
}>;

export function priceBatchTargetHash(target: PriceBatchTarget) {
  // Explicit decimal strings keep a stable fingerprint across Prisma versions.
  return managedPostSendPayloadHash({
    ...target,
    quotedCpm: target.quotedCpm?.toFixed() ?? null,
    recommendedPrice: target.recommendedPrice.toFixed(),
    minimumPrice: target.minimumPrice.toFixed(),
    agreedPrice: target.agreedPrice.toFixed(),
  });
}

export function priceBatchTargetHasExactPost(target: PriceBatchTarget) {
  return target.managedPostId === null
    ? target.managedPost === null
    : target.managedPost?.id === target.managedPostId &&
        target.managedPost.workspaceId === target.workspaceId &&
        target.managedPost.telegramChannelId === target.telegramChannelId;
}

/** Parent prices never overwrite deal metadata. Pin that metadata separately
 * from the advancing sale version and non-business confirmation receipts. */
export function priceBatchSaleHash(sale: TelegramAdSale) {
  return managedPostSendPayloadHash({
    ...sale,
    updatedAt: undefined,
    scheduledBotConfirmationSentAt: undefined,
    publishedBotConfirmationSentAt: undefined,
    externalAgreedAmount: sale.externalAgreedAmount?.toFixed() ?? null,
    sellerCommissionRate: sale.sellerCommissionRate.toFixed(),
  });
}
