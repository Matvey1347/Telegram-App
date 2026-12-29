import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  ConsumerFinanceDebtSettlement,
  ConsumerFinanceDebtSettlementInput,
} from '@telegram-system/shared';
import { acquirePostgresTransactionLock } from '@api/prisma/postgres-advisory-lock';
import { financeAccountAllocationLockKey } from '@consumer-finance/api/assets/finance-asset-locks';
import type { PrismaService } from '@api/prisma/prisma.service';
import type { TelegramBotDeliveryWriterPort } from '@api/domains/telegram/telegram-bots/core/telegram-bot-delivery-writer';
import type { FinanceLedgerService } from '@consumer-finance/api/ledger/finance-ledger.service';
import {
  assertFinanceIdempotency,
  financeRequestFingerprint,
} from '@consumer-finance/api/assets/finance-asset-idempotency';
import { financeObligationDate } from '@consumer-finance/api/obligations/finance-obligation-date';
import {
  IMPORTED_SETTLEMENT_COMMAND_PREFIX,
  lockFinancePreferencesAgainstImport,
} from '@consumer-finance/api/portability/finance-portability-settlements';
import {
  financeDebtSelect,
  financeDebtView,
} from '@consumer-finance/api/obligations/finance-obligation-view';

type DebtRow = Prisma.FinanceDebtGetPayload<{
  select: typeof financeDebtSelect;
}>;

export function settlementAmount(value: string) {
  try {
    const amount = new Prisma.Decimal(value);
    // Reject inputs that the DECIMAL(65,30) storage would silently round.
    if (
      !amount.isFinite() ||
      amount.lte(0) ||
      amount.decimalPlaces() > 30 ||
      amount.gte('1e35')
    )
      throw new Error();
    return amount;
  } catch {
    throw new BadRequestException(
      'Settlement amount must be positive and representable',
    );
  }
}

function settlementCommand(
  id: string,
  input: ConsumerFinanceDebtSettlementInput,
) {
  if (
    typeof input.clientCommandId !== 'string' ||
    input.clientCommandId.length < 8 ||
    input.clientCommandId.length > 160 ||
    /\s/u.test(input.clientCommandId) ||
    input.clientCommandId.startsWith(IMPORTED_SETTLEMENT_COMMAND_PREFIX)
  )
    throw new BadRequestException('A valid clientCommandId is required');
  const amount =
    input.amount == null ? undefined : settlementAmount(input.amount);
  // Omitted fields express a command to use the initial balance/account/date.
  // They are never replaced with mutable current values when fingerprinting.
  const fingerprint = financeRequestFingerprint({
    debtId: id,
    accountId: input.accountId ?? null,
    amount: amount?.toString() ?? null,
    settlementDate: input.settlementDate ?? null,
  });
  return { amount, fingerprint };
}

async function readReceipt(
  db: Pick<Prisma.TransactionClient, 'financeDebtSettlementReceipt'>,
  profileId: string,
  clientCommandId: string,
) {
  return db.financeDebtSettlementReceipt.findUnique({
    where: { profileId_clientCommandId: { profileId, clientCommandId } },
    select: { requestFingerprint: true, response: true },
  });
}

function replay(
  receipt: NonNullable<Awaited<ReturnType<typeof readReceipt>>>,
  fingerprint: string,
): ConsumerFinanceDebtSettlement {
  assertFinanceIdempotency(receipt.requestFingerprint, fingerprint);
  return {
    ...(receipt.response as unknown as ConsumerFinanceDebtSettlement),
    duplicate: true,
  };
}

export async function settleFinanceDebt(
  prisma: PrismaService,
  ledger: FinanceLedgerService,
  delivery: TelegramBotDeliveryWriterPort,
  profileId: string,
  id: string,
  input: ConsumerFinanceDebtSettlementInput,
  scheduleRemaining: (
    tx: Prisma.TransactionClient,
    debt: DebtRow,
  ) => Promise<Date | null>,
): Promise<ConsumerFinanceDebtSettlement> {
  const { amount, fingerprint } = settlementCommand(id, input);
  const prior = await readReceipt(prisma, profileId, input.clientCommandId);
  if (prior) return replay(prior, fingerprint);

  const result = await (async () => {
    try {
      // Capture rate/date inputs once outside the transaction; a durable replay
      // bypasses even this preflight and needs no external rate lookup.
      const profile = await ledger.profileContext(profileId);
      const now =
        input.settlementDate == null
          ? new Date().toISOString()
          : financeObligationDate(
              input.settlementDate,
              profile.timezone ?? 'UTC',
            ).toISOString();
      const occurredAt = new Date(now);
      const preflight = await prisma.financeDebt.findFirst({
        where: { id, profileId },
        select: { status: true, currency: true },
      });
      if (!preflight) throw new NotFoundException('Finance debt not found');
      if (preflight.status !== 'OPEN')
        throw new ConflictException({
          code: 'FINANCE_DEBT_ALREADY_SETTLED',
          message: 'Debt is already settled',
        });
      const rates = await ledger.prepareTransactionRateSource(profile, [
        { currency: preflight.currency, occurredAt: now },
      ]);
      return await prisma.$transaction(async (tx) => {
        await lockFinancePreferencesAgainstImport(tx, profileId);
        const concurrent = await readReceipt(
          tx,
          profileId,
          input.clientCommandId,
        );
        if (concurrent)
          return {
            value: replay(concurrent, fingerprint),
            reschedule: false,
            scheduledAt: null,
          };
        const existing = await tx.financeDebt.findFirst({
          where: { id, profileId },
          select: financeDebtSelect,
        });
        if (!existing) throw new NotFoundException('Finance debt not found');
        if (existing.status !== 'OPEN')
          throw new ConflictException({
            code: 'FINANCE_DEBT_ALREADY_SETTLED',
            message: 'Debt is already settled',
          });
        if (existing.currency !== preflight.currency)
          throw new ConflictException('Finance debt changed concurrently');

        const paidAmount =
          amount ?? settlementAmount(existing.amount.toString());
        // Preserve overpayments as real cash movements while flooring debt at zero.
        // All representable monetary digits fit in this precision.
        const ExactDecimal = Prisma.Decimal.clone({ precision: 65 });
        const remainingAmount = new Prisma.Decimal(
          ExactDecimal.max(
            0,
            new ExactDecimal(existing.amount.toString()).minus(paidAmount),
          ).toString(),
        );
        const fullySettled = remainingAmount.isZero();
        const transactionInput = {
          accountId: input.accountId ?? existing.accountId,
          type:
            existing.direction === 'I_OWE'
              ? ('EXPENSE' as const)
              : ('INCOME' as const),
          amount: paidAmount.toString(),
          description: existing.name,
          occurredAt: now,
        };
        // Serialize against account archive/currency updates before inspecting
        // the exact account snapshot the ledger will use to write this movement.
        await acquirePostgresTransactionLock(
          tx,
          financeAccountAllocationLockKey(
            profileId,
            transactionInput.accountId,
          ),
        );
        const writeContext = await ledger.prepareTransactionWriteContext(
          tx,
          profile.id,
          [transactionInput],
          rates,
        );
        const account = writeContext.accounts.get(transactionInput.accountId);
        if (!account)
          throw new BadRequestException('Settlement account must be active');
        if (account.currency !== existing.currency)
          throw new BadRequestException(
            'Settlement account currency must match debt currency',
          );
        const transaction = await ledger.createTransactionInTransaction(
          tx,
          profile,
          transactionInput,
          'MINI_APP',
          undefined,
          writeContext,
          {
            suppressMerchantMapping: true,
            purpose:
              existing.direction === 'I_OWE'
                ? 'DEBT_REPAYMENT'
                : 'REIMBURSEMENT',
          },
        );
        const claimed = await tx.financeDebt.updateMany({
          where: { id, profileId, status: 'OPEN', version: existing.version },
          data: {
            amount: remainingAmount,
            status: fullySettled ? 'SETTLED' : 'OPEN',
            settledAt: fullySettled ? occurredAt : null,
            settlementTransactionId: fullySettled ? transaction.id : null,
            version: { increment: 1 },
          },
        });
        if (claimed.count !== 1)
          throw new ConflictException('Finance debt changed concurrently');
        const debt = await tx.financeDebt.findUniqueOrThrow({
          where: { id },
          select: financeDebtSelect,
        });
        const value: ConsumerFinanceDebtSettlement = {
          debt: {
            ...financeDebtView(debt, profile.timezone ?? 'UTC', occurredAt),
            hasSettlementHistory: true,
          },
          transaction: {
            ...transaction,
            occurredAt: transaction.occurredAt.toISOString(),
            debtSettlementDebtId: id,
          },
          duplicate: false,
        };
        await tx.financeDebtSettlementReceipt.create({
          data: {
            profileId,
            debtId: id,
            transactionId: transaction.id,
            clientCommandId: input.clientCommandId,
            requestFingerprint: fingerprint,
            amount: paidAmount,
            currency: existing.currency,
            balanceBefore: existing.amount,
            balanceAfter: remainingAmount,
            debtVersion: existing.version + 1,
            occurredAt,
            response: value as unknown as Prisma.InputJsonValue,
          },
        });
        const canceled = await delivery.cancelPendingInTransaction(tx, {
          financeDebtId: id,
        });
        const scheduledAt =
          !fullySettled && canceled > 0
            ? await scheduleRemaining(tx, debt)
            : null;
        return { value, reschedule: true, scheduledAt };
      });
    } catch (error) {
      // A concurrent transaction may have committed between any two reads,
      // lost the debt CAS, won the unique command constraint, or committed
      // despite an ambiguous client transport error. Only read its durable
      // receipt *after* our failed transaction has rolled back.
      const committed = await readReceipt(
        prisma,
        profileId,
        input.clientCommandId,
      ).catch(() => {
        // No receipt is not the same as a failed read. Preserve the pending
        // command at the client if the commit outcome cannot be determined.
        throw new ServiceUnavailableException({
          code: 'FINANCE_DEBT_SETTLEMENT_OUTCOME_UNKNOWN',
          message:
            'Settlement outcome could not be verified. Retry the same command.',
        });
      });
      if (committed)
        return {
          value: replay(committed, fingerprint),
          reschedule: false,
          scheduledAt: null,
        };
      throw error;
    }
  })();
  if (result.reschedule) {
    if (result.scheduledAt) delivery.notify(result.scheduledAt);
    await delivery.reschedule();
  }
  return result.value;
}
