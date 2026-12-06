import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { TelegramAdSale } from '@telegram-system/shared';
import { managedPostSendPayloadHash } from '../telegram-channels/telegram-managed-post-send-journal.service';
import {
  checkoutAgreedPrices,
  type CheckoutIntent,
  checkoutPlacementReplayMatches,
} from './telegram-ad-sales-checkout-replay';

function canonicalInstant(value: string | null | undefined) {
  if (!value) return value;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp) : value;
}

/**
 * Hash validated checkout fields and preserve every placement and draft array
 * ordinal. Canonical field order and date spelling do not change the intent.
 */
export function checkoutWorkflowRequestFingerprint(dto: CheckoutIntent) {
  return managedPostSendPayloadHash({
    version: 1,
    intent: {
      ...dto,
      externalChannelOwner: dto.externalChannelOwner?.trim() || null,
      advertiserName: dto.advertiserName.trim(),
      advertiserTelegram: dto.advertiserTelegram?.trim() || null,
      advertiserContact: dto.advertiserContact?.trim() || null,
      advertiserCompanyName: dto.advertiserCompanyName?.trim() || null,
      reservedUntil: canonicalInstant(dto.reservedUntil),
      expectedCloseAt: canonicalInstant(dto.expectedCloseAt),
      nextActionAt: canonicalInstant(dto.nextActionAt),
      idempotencyKey: dto.idempotencyKey?.trim() || null,
      placements: dto.placements.map((placement) => ({
        ...placement,
        scheduledAt: canonicalInstant(placement.scheduledAt),
        manualPriceReason: placement.manualPriceReason?.trim() || null,
        managedPostDraft: placement.managedPostDraft
          ? {
              ...placement.managedPostDraft,
              buttonRows: placement.managedPostDraft.buttonRows ?? [],
            }
          : null,
      })),
      payment: dto.payment
        ? {
            ...dto.payment,
            paidAt: canonicalInstant(dto.payment.paidAt),
            notes: dto.payment.notes?.trim() || null,
            idempotencyKey: dto.payment.idempotencyKey?.trim() || null,
          }
        : null,
    },
  });
}

/** Call only after the existing checkout replay validation has passed. */
export async function restoreCheckoutWorkflowPlacementIds(
  prisma: Pick<
    Prisma.TransactionClient,
    'telegramAdSaleCheckoutWorkflowBinding'
  >,
  scope: { workspaceId: string; actorUserId: string },
  sale: TelegramAdSale,
  dto: CheckoutIntent,
): Promise<readonly string[] | null> {
  const binding = await prisma.telegramAdSaleCheckoutWorkflowBinding.findUnique(
    {
      where: {
        telegramAdSaleId_workspaceId: {
          telegramAdSaleId: sale.id,
          workspaceId: scope.workspaceId,
        },
      },
      select: {
        actorUserId: true,
        requestFingerprint: true,
        placementIds: true,
      },
    },
  );
  if (!binding) {
    if (
      sale.createdByUserId !== scope.actorUserId &&
      dto.placements.some((item) => item.managedPostDraft)
    )
      throw checkoutWorkflowReplayConflict();
    return null;
  }
  if (
    binding.actorUserId !== scope.actorUserId ||
    binding.requestFingerprint !== checkoutWorkflowRequestFingerprint(dto) ||
    binding.placementIds.length !== dto.placements.length ||
    new Set(binding.placementIds).size !== dto.placements.length ||
    !matchesPlacementOrdinals(sale.placements, binding.placementIds, dto)
  ) {
    throw checkoutWorkflowReplayConflict();
  }
  return binding.placementIds;
}

function matchesPlacementOrdinals(
  placements: TelegramAdSale['placements'],
  boundIds: string[],
  dto: CheckoutIntent,
) {
  const savedById = new Map(
    placements.map((placement) => [placement.id, placement]),
  );
  const prices = checkoutAgreedPrices(dto);
  return boundIds.every((id, index) => {
    const saved = savedById.get(id);
    return (
      saved &&
      checkoutPlacementReplayMatches(
        saved,
        dto.placements[index],
        prices[index],
      )
    );
  });
}

function checkoutWorkflowReplayConflict() {
  return new ConflictException(
    'Checkout workflow already belongs to a different or edited request. Reload the existing deal.',
  );
}
