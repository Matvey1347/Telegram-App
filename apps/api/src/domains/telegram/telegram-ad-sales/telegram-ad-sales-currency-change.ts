import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, TelegramAdSalePaymentStatus } from '@prisma/client';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';
import type { PrismaService } from '../../../prisma/prisma.service';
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
  sellerMemberId: true,
  sellerCommissionEnabled: true,
  sellerCommissionRate: true,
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

const LOCK_WAIT_MS = 15_000;
const CHANGE_WAIT_MS = 2_000;
const CHANGE_MS = 5_000;

const saleCurrencyLock = (saleId: string) => `ad-sale-currency:${saleId}`;

/** Runs a write that inherits the deal currency. A re-denomination in flight
 * commits first, so the write never stores the currency the deal just left. */
export const withSaleCurrency = <T>(
  prisma: Pick<PrismaService, '$transaction'>,
  workspaceId: string,
  saleId: string,
  requested: string | undefined,
  write: (tx: Prisma.TransactionClient, currency: string) => Promise<T>,
) =>
  prisma.$transaction(async (tx) => {
    await acquirePostgresTransactionLock(tx, saleCurrencyLock(saleId));
    const sale = await tx.telegramAdSale.findFirst({
      where: { id: saleId, workspaceId },
      select: { settlementCurrency: true },
    });
    if (!sale) throw new NotFoundException('Telegram ad sale not found');
    if (requested && requested !== sale.settlementCurrency) {
      throw new BadRequestException(
        `Placement currency (${requested}) must match the deal currency (${sale.settlementCurrency}). Reload the deal and retry.`,
      );
    }
    return write(tx, sale.settlementCurrency);
  });

/** Results already paid out from this receipt's old valuation are stored, not
 * derived; re-valuing the receipt would silently contradict them. Read inside
 * the serializable transaction, which starts under the member-finance lock, so a
 * concurrent distribution or payout cannot slip past. */
async function assertNoSettledResult(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  sale: MoneyState,
  paidAt: Date,
  to: string,
) {
  const distributed = await tx.reinvestmentDistribution.findFirst({
    where: {
      workspaceId,
      periodStart: { lte: paidAt },
      periodEnd: { gte: paidAt },
    },
    select: { periodStart: true, periodEnd: true },
  });
  if (distributed) {
    const day = (date: Date) => date.toISOString().slice(0, 10);
    throw new BadRequestException(
      `This deal's payment falls in ${day(distributed.periodStart)} – ${day(distributed.periodEnd)}, a period whose profit was already distributed. Changing its currency would change that result. Keep the deal as recorded and register the correction as a new deal in ${to}.`,
    );
  }
  const settled =
    sale.sellerMemberId &&
    sale.sellerCommissionEnabled &&
    sale.sellerCommissionRate.gt(0) &&
    (await tx.memberCompensationSettlement.findFirst({
      where: { workspaceId, workspaceMemberId: sale.sellerMemberId },
      select: { id: true },
    }));
  if (settled) {
    throw new BadRequestException(
      `The seller of this deal already received a commission settlement, and this payment counts toward that commission. Keep the deal as recorded and register the correction as a new deal in ${to}.`,
    );
  }
}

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
  const account = dto.accountId
    ? await operations.prisma.account.findFirst({
        where: { id: dto.accountId, workspaceId, isActive: true, currency: to },
        select: { id: true },
      })
    : null;
  if (!account && (payment || dto.accountId)) {
    throw new BadRequestException(
      `Choose an active account in ${to} to hold this deal's payment.`,
    );
  }
  let receipt: { accountId: string; rate: Prisma.Decimal } | null = null;
  if (payment && account) {
    assertConsistentCashPayment(payment, workspaceId);
    const { rate } = await operations.resolveRateToPrimary(
      workspaceId,
      to,
      payment.paidAt,
    );
    receipt = { accountId: account.id, rate: decimal(rate) };
  }

  const change = async (tx: Prisma.TransactionClient) => {
    const current = await loadMoneyState(tx, workspaceId, saleId);
    if (!current || moneyVersion(current) !== moneyVersion(state)) {
      throw new ConflictException(
        'Ad sale data changed since it was opened. Reload the deal and retry.',
      );
    }
    if (payment) {
      await assertNoSettledResult(tx, workspaceId, current, payment.paidAt, to);
    }
    await tx.telegramAdSale.update({
      where: { id: saleId, workspaceId },
      data: { settlementCurrency: to },
    });
    await tx.telegramAdSalePlacement.updateMany({
      where: { telegramAdSaleId: saleId, workspaceId },
      data: { currency: to },
    });
    if (payment && receipt) {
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
    }
    // Stored advertiser totals are valued in the primary currency: they commit
    // with the change or not at all.
    if (current.advertiserId) {
      await operations.recalculateAdvertiserStats(
        workspaceId,
        current.advertiserId,
        tx,
      );
    }
  };
  const startedAt = Date.now();
  await operations.prisma
    .$transaction(
      async (locks) => {
        // Held until the change has committed: profit distribution, commission
        // payouts and new placements wait instead of reading the old valuation.
        // The serializable snapshot starts only once both locks are ours.
        await acquirePostgresTransactionLock(
          locks,
          `member-finance:${workspaceId}`, // MemberFinanceService.lockMemberFinance
        );
        await acquirePostgresTransactionLock(locks, saleCurrencyLock(saleId));
        // The locks die with this outer transaction. The change starts only
        // while its own deadline (CHANGE_MS after at most CHANGE_WAIT_MS) is
        // sure to pass before the outer one can expire and release them.
        if (Date.now() - startedAt > LOCK_WAIT_MS) {
          throw new ConflictException(
            'The deal is busy with another financial operation. Retry in a moment.',
          );
        }
        await operations.prisma.$transaction(change, {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          maxWait: CHANGE_WAIT_MS,
          timeout: CHANGE_MS,
        });
      },
      { timeout: LOCK_WAIT_MS + CHANGE_WAIT_MS + CHANGE_MS + 5_000 },
    )
    .catch(rethrowPaymentWriteConflict);
  return operations.getSale(userId, saleId) as Promise<unknown>;
}
