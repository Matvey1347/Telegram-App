import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, TelegramAdSalePaymentStatus } from '@prisma/client';
import type { ChangeTelegramAdSaleCurrencyDto } from './dto';
import { decimal } from './domain/decimal';
import type { TelegramAdSalesOperations } from './telegram-ad-sales.service';
import {
  assertConsistentCashPayment,
  nextPaymentVersion,
  paymentInclude,
  paymentVersionWhere,
  rethrowPaymentWriteConflict,
  verifyPaymentAccount,
} from './telegram-ad-sale-payment-write';

const moneyState = {
  settlementCurrency: true,
  advertiserId: true,
  placements: { select: { id: true, currency: true } },
  payments: { include: paymentInclude },
} satisfies Prisma.TelegramAdSaleSelect;

type MoneyState = Prisma.TelegramAdSaleGetPayload<{
  select: typeof moneyState;
}>;

const loadMoneyState = (
  client: Pick<Prisma.TransactionClient, 'telegramAdSale'>,
  workspaceId: string,
  saleId: string,
) =>
  client.telegramAdSale.findFirst({
    where: { id: saleId, workspaceId },
    select: moneyState,
  });

/** Everything the checks below relied on; a different value inside the
 * transaction means the deal was edited after it was checked. */
const moneyVersion = (state: MoneyState) =>
  JSON.stringify([
    state.settlementCurrency,
    state.placements.map(({ id, currency }) => [id, currency]),
    state.payments.map(({ id, status, updatedAt }) => [id, status, updatedAt]),
  ]);

/**
 * Re-denominates a whole deal: the same number of units in another currency.
 * It never converts an amount. Only the primary-currency valuation of the
 * receipt is recomputed, at the new currency's rate for the payment date.
 * Deals that cannot be moved as one consistent unit are refused untouched.
 */
export async function changeSaleCurrency(
  operations: Pick<
    TelegramAdSalesOperations,
    | 'getSale'
    | 'prisma'
    | 'recalculateAdvertiserStats'
    | 'resolveRateToPrimary'
    | 'workspace'
  >,
  userId: string,
  saleId: string,
  dto: ChangeTelegramAdSaleCurrencyDto,
): Promise<unknown> {
  const workspaceId = await operations.workspace(userId);
  const state = await loadMoneyState(operations.prisma, workspaceId, saleId);
  if (!state) throw new NotFoundException('Telegram ad sale not found');
  const from = state.settlementCurrency;
  const to = dto.currency;
  const active = state.payments.filter(
    (payment) => payment.status === TelegramAdSalePaymentStatus.ACTIVE,
  );
  const used = new Set([
    from,
    ...state.placements.map((placement) => placement.currency),
    ...active.flatMap((payment) => [
      payment.currency,
      ...payment.allocations.map((allocation) => allocation.currency),
    ]),
  ]);
  if (used.size > 1) {
    throw new BadRequestException(
      `This deal already mixes currencies (${[...used].join(', ')}). Align its placements and payment to ${from} first, or create a new deal in ${to}.`,
    );
  }
  const payment = active.at(0);
  if (from === to) {
    if (payment && dto.accountId && dto.accountId !== payment.accountId) {
      throw new BadRequestException(
        `This deal is already in ${to}. Change the account in the payment editor.`,
      );
    }
    return operations.getSale(userId, saleId) as Promise<unknown>;
  }
  if (state.payments.length > active.length) {
    throw new BadRequestException(
      `This deal has a refunded (voided) payment whose reversal stays in ${from}. Create a new deal in ${to} instead.`,
    );
  }
  if (active.length > 1) {
    throw new BadRequestException(
      `This deal has ${active.length} payments. Its currency can change only with one payment: delete the extra payments, change the currency, then register them again in ${to}.`,
    );
  }
  let receipt: { accountId: string; rate: Prisma.Decimal } | null = null;
  if (payment) {
    assertConsistentCashPayment(payment, workspaceId);
    const account = dto.accountId
      ? await operations.prisma.account.findFirst({
          where: {
            id: dto.accountId,
            workspaceId,
            isActive: true,
            currency: to,
          },
          select: { id: true },
        })
      : null;
    if (!account) {
      throw new BadRequestException(
        `Choose an active account in ${to} to hold this deal's payment.`,
      );
    }
    const { rate } = await operations.resolveRateToPrimary(
      workspaceId,
      to,
      payment.paidAt,
    );
    receipt = { accountId: account.id, rate: decimal(rate) };
  }

  await operations.prisma
    .$transaction(
      async (tx) => {
        const current = await loadMoneyState(tx, workspaceId, saleId);
        if (!current || moneyVersion(current) !== moneyVersion(state)) {
          throw new ConflictException(
            'Ad sale data changed since it was opened. Reload the deal and retry.',
          );
        }
        await tx.telegramAdSale.update({
          where: { id: saleId, workspaceId },
          data: { settlementCurrency: to },
        });
        await tx.telegramAdSalePlacement.updateMany({
          where: { telegramAdSaleId: saleId, workspaceId },
          data: { currency: to },
        });
        if (!payment || !receipt) return;
        await verifyPaymentAccount(tx, workspaceId, receipt.accountId, to);
        const valuation = {
          currency: to,
          amountInPrimaryCurrency: payment.amount.times(receipt.rate),
          exchangeRateToPrimary: receipt.rate,
        };
        await tx.transaction.update({
          where: { id: payment.transactionId!, workspaceId, deletedAt: null },
          data: { accountId: receipt.accountId, ...valuation },
        });
        for (const allocation of payment.allocations) {
          await tx.telegramAdSalePaymentAllocation.update({
            where: { id: allocation.id, workspaceId },
            data: {
              currency: to,
              amountInPrimaryCurrency: allocation.amount.times(receipt.rate),
            },
          });
        }
        await tx.telegramAdSalePayment.update({
          where: paymentVersionWhere(payment),
          data: {
            updatedAt: nextPaymentVersion(payment),
            accountId: receipt.accountId,
            ...valuation,
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    )
    .catch(rethrowPaymentWriteConflict);
  if (state.advertiserId) {
    await operations.recalculateAdvertiserStats(
      workspaceId,
      state.advertiserId,
    );
  }
  return operations.getSale(userId, saleId) as Promise<unknown>;
}
