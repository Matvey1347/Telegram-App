import { BadRequestException, ConflictException } from '@nestjs/common';
import type { TelegramAdSale } from '@telegram-system/shared';
import { allocateTelegramAdSalesTotalPrice } from '@telegram-system/shared';
import { decimal } from './domain/decimal';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { CreateTelegramAdSaleCheckoutDto } from './dto';

export type CheckoutIntent = Omit<
  CreateTelegramAdSaleCheckoutDto,
  'payment'
> & {
  payment?: CreateTelegramAdSaleCheckoutDto['payment'];
};

export function normalizeCheckout(
  dto: CreateTelegramAdSaleCheckoutDto,
): CheckoutIntent {
  if (dto.financeSkipped) {
    if (dto.payment)
      throw new BadRequestException(
        'A finance-skipped sale cannot include a payment',
      );
    const idempotencyKey = dto.idempotencyKey?.trim();
    if (!idempotencyKey)
      throw new BadRequestException(
        'An idempotency key is required for a finance-skipped sale',
      );
    return { ...dto, idempotencyKey, financeSkipped: true };
  }
  if (!dto.payment) throw new BadRequestException('Payment is required');
  return {
    ...dto,
    idempotencyKey: dto.payment.idempotencyKey ?? undefined,
    financeSkipped: false,
    payment: dto.payment,
  };
}

export function checkoutPlacementSlotKey(placement: {
  telegramChannelId: string;
  scheduledAt: string;
}) {
  const timestamp = Date.parse(placement.scheduledAt);
  return Number.isFinite(timestamp)
    ? `${placement.telegramChannelId}:${timestamp}`
    : null;
}

export function checkoutPlacementReplayMatches(
  saved: TelegramAdSale['placements'][number],
  requested: CheckoutIntent['placements'][number],
  agreedPrice: number,
  requestedSlot = checkoutPlacementSlotKey(requested),
) {
  return (
    requestedSlot !== null &&
    checkoutPlacementSlotKey(saved) === requestedSlot &&
    saved.currency === requested.currency &&
    decimal(saved.agreedPrice).equals(agreedPrice) &&
    (saved.telegramAdProductId ?? null) ===
      (requested.telegramAdProductId ?? null) &&
    (saved.telegramChannelNetworkId ?? null) ===
      (requested.telegramChannelNetworkId ?? null)
  );
}

export function checkoutAgreedPrices(dto: CheckoutIntent): number[] {
  if (dto.priceAllocation?.mode !== 'PROPORTIONAL_BY_AUDIENCE') {
    return dto.placements.map((placement) => placement.agreedPrice);
  }
  if (
    dto.payment &&
    !decimal(dto.payment.amount).equals(dto.priceAllocation.totalAmount)
  ) {
    throw new BadRequestException(
      'Payment amount must equal the total placement price',
    );
  }
  try {
    return allocateTelegramAdSalesTotalPrice(
      dto.priceAllocation.totalAmount,
      dto.placements.map((placement, index) => ({
        key: `${placement.telegramChannelId}:${index}`,
        weight: placement.recommendedPrice,
      })),
    ).map((share) => share.amount);
  } catch (error) {
    throw new BadRequestException(
      error instanceof Error ? error.message : 'Invalid total placement price',
    );
  }
}

/** Recover a committed checkout after a network/serialization/unique conflict.
 * Key is workspace-scoped on both records. Do not return another intent. */
export async function findCheckoutReplayId(
  prisma: PrismaService,
  workspaceId: string,
  key: string | null,
): Promise<string | null> {
  if (!key) return null;
  const sale = await prisma.telegramAdSale.findFirst({
    where: { workspaceId, idempotencyKey: key },
    select: { id: true },
  });
  if (sale) return sale.id;
  const payment = await prisma.telegramAdSalePayment.findFirst({
    where: { workspaceId, idempotencyKey: key },
    select: { telegramAdSaleId: true },
  });
  return payment?.telegramAdSaleId ?? null;
}

export function assertCheckoutReplayMatches(
  sale: TelegramAdSale,
  dto: CheckoutIntent,
  key: string | null,
  generatedPaymentTimestamp = false,
): void {
  const prices = checkoutAgreedPrices(dto);
  const remaining = [...sale.placements];
  const placementsMatch =
    dto.placements.length === remaining.length &&
    dto.placements.every((requested, index) => {
      const requestedSlot = checkoutPlacementSlotKey(requested);
      if (!requestedSlot) return false;
      const match = remaining.findIndex((saved) =>
        checkoutPlacementReplayMatches(
          saved,
          requested,
          prices[index],
          requestedSlot,
        ),
      );
      if (match < 0) return false;
      remaining.splice(match, 1);
      return true;
    });
  const payments = sale.payments ?? [];
  const existing = payments.find((payment) => payment.idempotencyKey === key);
  const paymentMatches = dto.payment
    ? existing?.status === 'ACTIVE' &&
      existing.accountId === dto.payment.accountId &&
      decimal(existing.amount).equals(dto.payment.amount) &&
      existing.currency === dto.payment.currency &&
      (generatedPaymentTimestamp ||
        new Date(existing.paidAt).getTime() ===
          new Date(dto.payment.paidAt).getTime()) &&
      existing.notes === (dto.payment.notes?.trim() || null)
    : sale.financeSkipped === true && !payments.length;
  if (
    sale.settlementCurrency !== dto.settlementCurrency ||
    (sale.externalChannelOwner ?? null) !==
      (dto.externalChannelOwner?.trim() || null) ||
    (dto.advertiserId && sale.advertiserId !== dto.advertiserId) ||
    sale.status === 'CANCELLED' ||
    !placementsMatch ||
    !paymentMatches
  ) {
    throw new ConflictException(
      'Checkout idempotency key already belongs to a different or edited sale. Reload the existing deal.',
    );
  }
}
