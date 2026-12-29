import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import type { TelegramAdSale } from '@telegram-system/shared';
import { decimal } from './domain/decimal';
import { assertExpectedEditVersion } from './telegram-ad-sale-payment-write';
import type { TelegramAdSaleEditWorkflowDto } from './dto';
import { TelegramAdSalesService } from './telegram-ad-sales.service';

/**
 * A price cut to 0 is refused while payment shares still cover the placement, so payments (which clear
 * the shares) are saved first; a raise needs the old order, so any raise keeps placements first.
 */
export function savesPaymentsFirst(
  edits: { id: string; agreedPrice: number }[],
  saved: { id: string; agreedPrice: string }[],
) {
  const change = edits.map((edit) =>
    decimal(edit.agreedPrice).comparedTo(
      saved.find((item) => item.id === edit.id)!.agreedPrice,
    ),
  );
  return change.includes(-1) && !change.includes(1);
}

/**
 * A price cut to 0 is refused while payment shares still cover the placement, so payments (which clear
 * the shares) are saved first; a raise needs the old order, so any raise keeps placements first.
 */
export function savesPaymentsFirst(
  edits: { id: string; agreedPrice: number }[],
  saved: { id: string; agreedPrice: string }[],
) {
  const change = edits.map((edit) =>
    decimal(edit.agreedPrice).comparedTo(
      saved.find((item) => item.id === edit.id)!.agreedPrice,
    ),
  );
  return change.includes(-1) && !change.includes(1);
}

@Injectable()
export class TelegramAdSalesEditWorkflowService {
  constructor(private readonly sales: TelegramAdSalesService) {}

  /** Everything that can be refused before the first write. Returns the sale it was checked against. */
  async validate(
    userId: string,
    saleId: string,
    dto: TelegramAdSaleEditWorkflowDto,
  ) {
    const currentSale = (await this.sales.getSale(
      userId,
      saleId,
    )) as TelegramAdSale;
    const originalPlacements = new Map(
      currentSale.placements.map((placement) => [placement.id, placement]),
    );
    const originalPayments = new Map(
      (currentSale.payments ?? []).map((payment) => [payment.id, payment]),
    );
    // Reject stale drafts before beginning any of the independently committed
    // remote/sale operations. The individual mutations still check their CAS.
    for (const placement of dto.placements) {
      const current = originalPlacements.get(placement.id);
      if (!current)
        throw new ConflictException('Placement no longer belongs to the deal');
      assertExpectedEditVersion(current.updatedAt, placement.expectedUpdatedAt);
      const financialChanged =
        !decimal(current.agreedPrice).equals(placement.agreedPrice) ||
        current.currency !== placement.currency;
      const scheduleChanged =
        new Date(current.scheduledAt).getTime() !==
          new Date(placement.scheduledAt).getTime() ||
        (current.managedPost?.status === 'SCHEDULED' &&
          new Date(current.managedPost.scheduledAt ?? 0).getTime() !==
            new Date(placement.scheduledAt).getTime());
      const formatChanged =
        placement.telegramAdProductId !== undefined &&
        placement.telegramAdProductId !== current.telegramAdProductId;
      if (
        financialChanged &&
        current.managedPostId &&
        !current.publishedAt &&
        current.managedPost?.status !== 'PUBLISHED' &&
        (current.status === 'SCHEDULED' ||
          current.managedPost?.status === 'SCHEDULED') &&
        (scheduleChanged || formatChanged)
      ) {
        throw new BadRequestException(
          'Save placement price or currency separately before rescheduling a managed post',
        );
      }
    }
    for (const payment of dto.payments) {
      const current = originalPayments.get(payment.id);
      if (!current)
        throw new ConflictException('Payment no longer belongs to the deal');
      assertExpectedEditVersion(current.updatedAt, payment.expectedUpdatedAt);
    }
    // Money must change together or not at all: validate every payment account before the first write.
    if (dto.payments.some((payment) => payment.accountId !== undefined && !payment.accountId.trim())) {
      throw new BadRequestException('Choose an account for every payment');
    }
    await this.sales.assertActiveAccounts(
      userId,
      // The account the update will use: the one in the draft, else the stored one.
      dto.payments.map((payment) => payment.accountId ?? originalPayments.get(payment.id)!.accountId),
    );
    await this.sales.assertDealEditCanMoveRemoval(userId, saleId, dto.placements);
    return currentSale;
  }
}
