import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  ConsumerFinanceDebtOffset,
  ConsumerFinanceDebtOffsetInput,
} from '@telegram-system/shared';
import type { PrismaService } from '@api/prisma/prisma.service';
import type { TelegramBotDeliveryWriterPort } from '@api/domains/telegram/telegram-bots/core/telegram-bot-delivery-writer';
import {
  assertFinanceIdempotency,
  financeRequestFingerprint,
} from '@consumer-finance/api/assets/finance-asset-idempotency';
import {
  financeDebtSelect,
  financeDebtView,
} from '@consumer-finance/api/obligations/finance-obligation-view';
import {
  IMPORTED_SETTLEMENT_COMMAND_PREFIX,
  lockFinanceWriterAgainstImport,
} from '@consumer-finance/api/portability/finance-portability-settlements';
import { settlementAmount } from './finance-debt-settlement';

// All representable monetary digits fit in this precision.
const ExactDecimal = Prisma.Decimal.clone({ precision: 65 });

/** The opposite debt's receipt has its own command id; clients cannot use it. */
const COUNTER_RECEIPT_COMMAND_PREFIX = 'offset-counter:';

const conflict = (code: string, message: string) =>
  new ConflictException({ code, message });

/**
 * Settles part of two opposite debts against each other. No cash moves, so
 * accounts, transactions and analytics stay untouched; each debt keeps its own
 * immutable receipt that names the other one.
 */
export async function offsetFinanceDebts(
  prisma: PrismaService,
  delivery: TelegramBotDeliveryWriterPort,
  profileId: string,
  id: string,
  input: ConsumerFinanceDebtOffsetInput,
  refreshReminder: (
    tx: Prisma.TransactionClient,
    debtId: string,
  ) => Promise<void>,
): Promise<ConsumerFinanceDebtOffset> {
  const { clientCommandId, counterDebtId } = input;
  if (
    clientCommandId.startsWith(IMPORTED_SETTLEMENT_COMMAND_PREFIX) ||
    clientCommandId.startsWith(COUNTER_RECEIPT_COMMAND_PREFIX)
  )
    throw new BadRequestException('A valid clientCommandId is required');
  if (counterDebtId === id)
    throw new BadRequestException('A debt cannot be offset against itself');
  const amount = settlementAmount(input.amount);
  const fingerprint = financeRequestFingerprint({
    kind: 'offset',
    debtId: id,
    counterDebtId,
    amount: amount.toString(),
    debtVersion: input.debtVersion,
    counterDebtVersion: input.counterDebtVersion,
  });

  const result = await prisma.$transaction(async (tx) => {
    // Exclusive per profile: retries and other debt writes run one at a time.
    await lockFinanceWriterAgainstImport(tx, profileId);
    const { timezone } = await tx.financeProfile.findUniqueOrThrow({
      where: { id: profileId },
      select: { timezone: true },
    });
    const read = async () => {
      const rows = await tx.financeDebt.findMany({
        where: { profileId, id: { in: [id, counterDebtId] } },
        select: financeDebtSelect,
      });
      const debt = rows.find((row) => row.id === id);
      const counterDebt = rows.find((row) => row.id === counterDebtId);
      if (!debt || !counterDebt)
        throw new NotFoundException('Finance debt not found');
      return { debt, counterDebt };
    };
    const view = async (duplicate: boolean) => {
      const { debt, counterDebt } = await read();
      return {
        debt: financeDebtView(debt, timezone),
        counterDebt: financeDebtView(counterDebt, timezone),
        duplicate,
      };
    };

    const prior = await tx.financeDebtSettlementReceipt.findUnique({
      where: { profileId_clientCommandId: { profileId, clientCommandId } },
      select: { requestFingerprint: true },
    });
    if (prior) {
      assertFinanceIdempotency(prior.requestFingerprint, fingerprint);
      return view(true);
    }

    const { debt, counterDebt } = await read();
    if (debt.status !== 'OPEN' || counterDebt.status !== 'OPEN')
      throw conflict(
        'FINANCE_DEBT_ALREADY_SETTLED',
        'Debt is already settled',
      );
    if (
      debt.version !== input.debtVersion ||
      counterDebt.version !== input.counterDebtVersion
    )
      throw conflict(
        'FINANCE_DEBT_CHANGED',
        'Debt changed since it was opened',
      );
    if (debt.direction === counterDebt.direction)
      throw new BadRequestException('Only opposite debts can be offset');
    if (debt.currency !== counterDebt.currency)
      throw new BadRequestException('Offset debts must share one currency');
    if (amount.gt(debt.amount) || amount.gt(counterDebt.amount))
      throw new BadRequestException('Offset exceeds the remaining debt');

    const occurredAt = new Date();
    const apply = async (
      row: typeof debt,
      oppositeId: string,
      commandId: string,
    ) => {
      const balanceAfter = new Prisma.Decimal(
        new ExactDecimal(row.amount.toString()).minus(amount).toString(),
      );
      const settled = balanceAfter.isZero();
      const claimed = await tx.financeDebt.updateMany({
        where: { id: row.id, profileId, status: 'OPEN', version: row.version },
        data: {
          amount: balanceAfter,
          status: settled ? 'SETTLED' : 'OPEN',
          settledAt: settled ? occurredAt : null,
          version: { increment: 1 },
        },
      });
      if (claimed.count !== 1)
        throw conflict(
          'FINANCE_DEBT_CHANGED',
          'Finance debt changed concurrently',
        );
      await tx.financeDebtSettlementReceipt.create({
        data: {
          profileId,
          debtId: row.id,
          counterDebtId: oppositeId,
          clientCommandId: commandId,
          requestFingerprint: fingerprint,
          amount,
          currency: row.currency,
          balanceBefore: row.amount,
          balanceAfter,
          debtVersion: row.version + 1,
          occurredAt,
          // A retry answers with the current debts, not a stored snapshot.
          response: Prisma.JsonNull,
        },
      });
      if (settled)
        await delivery.cancelPendingInTransaction(tx, {
          financeDebtId: row.id,
        });
      else await refreshReminder(tx, row.id);
    };
    await apply(debt, counterDebtId, clientCommandId);
    await apply(
      counterDebt,
      id,
      `${COUNTER_RECEIPT_COMMAND_PREFIX}${randomUUID()}`,
    );
    return view(false);
  });
  if (!result.duplicate) await delivery.reschedule();
  return result;
}
