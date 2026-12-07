import type { Prisma } from '@prisma/client';

/** An import update must be entirely local and cannot alter a managed delivery. */
export const ordinaryDraftImportWhere = {
  status: 'DRAFT',
  scheduledAt: null,
  publishedAt: null,
  telegramScheduledMessageIds: { isEmpty: true },
  telegramMessageIds: { isEmpty: true },
  telegramRemoteStatus: 'NONE',
  deliveryClaimOwner: null,
  origin: 'SYSTEM',
  remoteImportKey: null,
  postBatchDelivery: { is: null },
  mutualPromotionDelivery: { is: null },
  adSalePlacements: { none: {} },
  sendOperations: { none: {} },
  nativeRecovery: { is: null },
  scheduleAdmission: { is: null },
  OR: [
    { groupId: null },
    { group: { is: { isSystem: false, systemKey: null } } },
  ],
} satisfies Prisma.TelegramManagedPostWhereInput;
