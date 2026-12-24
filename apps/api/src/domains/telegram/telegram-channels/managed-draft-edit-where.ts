import type { Prisma } from '@prisma/client';
import type {
  TelegramManagedPostDraftPrecondition,
  TelegramUnifiedImportEditorial,
} from '@telegram-system/shared';

export type ManagedDraftEditOptions = {
  draftOnly: true;
  editorial?: TelegramUnifiedImportEditorial;
  expectedRevision?: Date;
  placementId?: string;
  saleId?: string;
};

export function managedDraftEditWhere(
  options?: ManagedDraftEditOptions,
  precondition?: TelegramManagedPostDraftPrecondition,
): Prisma.TelegramManagedPostWhereInput | undefined {
  if (!options?.draftOnly && !precondition) return undefined;
  const placementId = precondition ? undefined : options?.placementId;
  const expectedRevision = precondition
    ? new Date(precondition.updatedAt)
    : options?.expectedRevision;
  return {
    OR: [
      { status: 'DRAFT', scheduledAt: null },
      ...(placementId
        ? [{ status: 'SCHEDULED' as const, scheduleMode: 'LOCAL' }]
        : []),
    ],
    publishedAt: null,
    telegramScheduledMessageIds: { isEmpty: true },
    telegramMessageIds: { isEmpty: true },
    telegramRemoteStatus: 'NONE',
    deliveryClaimOwner: null,
    postBatchDelivery: { is: null },
    origin: 'SYSTEM',
    ...(precondition || options?.editorial
      ? {
          AND: [
            {
              OR: [
                { groupId: null },
                { group: { is: { isSystem: false, systemKey: null } } },
              ],
            },
          ],
        }
      : {}),
    remoteImportKey: null,
    sendOperations: { none: {} },
    ...(expectedRevision && { updatedAt: expectedRevision }),
    adSalePlacements: placementId
      ? {
          every: { id: placementId },
          some: {
            id: placementId,
            telegramAdSaleId: options?.saleId,
            status: { in: ['DRAFT', 'RESERVED', 'SCHEDULED'] },
          },
        }
      : { none: {} },
    mutualPromotionDelivery: { is: null },
    ...(precondition && {
      // Bot Ads keep the creative of a campaign in an ordinary SYSTEM draft.
      botAdLink: { is: null },
      deliveryClaimExpiresAt: null,
      telegramPostId: null,
      telegramMessageUrls: { isEmpty: true },
      scheduleTargetAt: null,
      publicationSlotId: null,
      scheduleAdmission: { is: null },
      nativeRecovery: { is: null },
    }),
  };
}
