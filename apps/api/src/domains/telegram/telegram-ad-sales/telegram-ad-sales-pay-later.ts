import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { decimal } from './domain/decimal';
import type { CreateTelegramAdSaleCheckoutDto } from './dto';

type PaymentlessCheckout = Omit<CreateTelegramAdSaleCheckoutDto, 'payment'> & {
  idempotencyKey: string;
  financeSkipped: boolean;
};

/** A checkout that writes no money. «Бесплатно» is a free deal (`financeSkipped`); «Оплата будет позже»
 *  keeps its price and waits for the whole payment, so it is never marked as skipped. */
export function paymentlessCheckout(
  dto: CreateTelegramAdSaleCheckoutDto,
): PaymentlessCheckout {
  const kind = dto.paymentLater ? 'paid later' : 'finance-skipped';
  if (dto.payment) {
    throw new BadRequestException(`A ${kind} sale cannot include a payment`);
  }
  const idempotencyKey = dto.idempotencyKey?.trim();
  if (!idempotencyKey) {
    throw new BadRequestException(
      `An idempotency key is required for a ${kind} sale`,
    );
  }
  if (!dto.paymentLater)
    return { ...dto, idempotencyKey, financeSkipped: true };
  if (dto.financeSkipped || dto.externalChannelOwner !== undefined)
    throw new BadRequestException(
      'Only a priced sale in own channels can be paid later',
    );
  // A payment is in the deal currency and is split over the placements: another currency could never be paid.
  if (
    dto.placements.some(
      (placement) => placement.currency !== dto.settlementCurrency,
    )
  )
    throw new BadRequestException(
      'Deal settlement and placement currencies must match',
    );
  if (dto.dealKind === 'LEADS') {
    if (
      dto.priceAllocation ||
      dto.placements.some((p) => !decimal(p.agreedPrice ?? 0).isZero())
    )
      throw new BadRequestException(
        'A deferred leads deal cannot include a placement price',
      );
    if (dto.leadCount != null && dto.leadUnitPrice == null)
      throw new BadRequestException('A lead count requires a price');
    return { ...dto, idempotencyKey, financeSkipped: false };
  }
  const total = dto.priceAllocation
    ? decimal(dto.priceAllocation.totalAmount)
    : dto.placements.reduce(
        (sum, placement) => sum.plus(placement.agreedPrice ?? 0),
        decimal(0),
      );
  if (!total.gt(0))
    throw new BadRequestException('A sale paid later needs its price');
  return { ...dto, idempotencyKey, financeSkipped: false };
}

/** The account a deal paid later expects its money on: an active one of the workspace, in the deal currency. */
export async function expectedPaymentAccount(
  tx: Pick<Prisma.TransactionClient, 'account'>,
  workspaceId: string,
  accountId: string | null | undefined,
  currency: string,
): Promise<string | null> {
  if (!accountId) return null;
  const account = await tx.account.findFirst({
    where: { id: accountId, workspaceId, isActive: true },
    select: { id: true, currency: true },
  });
  if (!account) throw new NotFoundException('Account not found');
  if (account.currency !== currency)
    throw new BadRequestException(
      'The expected account must be in the deal currency',
    );
  return account.id;
}
