import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type {
  ConsumerFinanceDebtSettlement,
  ConsumerFinanceImportDebtSettlement,
  ConsumerFinanceImportDocument,
} from '@telegram-system/shared';
import { acquirePostgresTransactionLock } from '@api/prisma/postgres-advisory-lock';
import { financeRequestFingerprint } from '@consumer-finance/api/assets/finance-asset-idempotency';

export const IMPORTED_SETTLEMENT_COMMAND_PREFIX = 'imported:';

const profileLockKey = (profileId: string) => `finance-import:${profileId}`;

// Held by imports only, so writers can tell a running import from another write.
const importRunKey = (profileId: string) => `finance-import-run:${profileId}`;

export async function lockFinanceImport(
  tx: Prisma.TransactionClient,
  profileId: string,
) {
  await acquirePostgresTransactionLock(tx, importRunKey(profileId));
  await acquirePostgresTransactionLock(tx, profileLockKey(profileId));
}

export function isFinanceImportInProgress(error: unknown) {
  if (!(error instanceof ConflictException)) return false;
  const response = error.getResponse() as { code?: string };
  return response.code === 'FINANCE_IMPORT_IN_PROGRESS';
}

/** Fail promptly during an import, without occupying a connection of the shared pool. */
async function rejectDuringFinanceImport(
  tx: Prisma.TransactionClient,
  profileId: string,
) {
  const rows = await tx.$queryRaw<Array<{ locked: boolean }>>(
    Prisma.sql`SELECT pg_try_advisory_xact_lock_shared(hashtextextended(${importRunKey(profileId)}, 0)) AS locked`,
  );
  if (!rows[0]?.locked)
    throw new ConflictException({
      code: 'FINANCE_IMPORT_IN_PROGRESS',
      message: 'A Finance import is in progress. Please try again.',
    });
}

/** Exclusive lock for profile writes that must not overlap other protected writes. */
export async function lockFinanceWriterAgainstImport(
  tx: Prisma.TransactionClient,
  profileId: string,
) {
  await rejectDuringFinanceImport(tx, profileId);
  await acquirePostgresTransactionLock(tx, profileLockKey(profileId));
}

async function lockFinanceSettlementAgainstImport(
  tx: Prisma.TransactionClient,
  profileId: string,
) {
  await tx.$executeRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock_shared(hashtextextended(${profileLockKey(profileId)}, 0))`,
  );
}

export async function lockFinancePreferencesAgainstImport(
  tx: Prisma.TransactionClient,
  profileId: string,
) {
  await rejectDuringFinanceImport(tx, profileId);
  await lockFinanceSettlementAgainstImport(tx, profileId);
}

export function financeSettlementValuations(
  document: ConsumerFinanceImportDocument,
) {
  const entries =
    document.version === 2 ? (document.data.debtSettlementHistory ?? []) : [];
  return new Map(
    entries.flatMap(({ transactionRef, valuation }) =>
      valuation && transactionRef
        ? [[transactionRef, valuation] as const]
        : [],
    ),
  );
}

export async function readFinanceSettlementHistory(
  tx: Prisma.TransactionClient,
  profileId: string,
): Promise<ConsumerFinanceImportDebtSettlement[]> {
  const receipts = await tx.financeDebtSettlementReceipt.findMany({
    where: { profileId },
    orderBy: [{ debtId: 'asc' }, { balanceBefore: 'desc' }],
    select: {
      id: true,
      debtId: true,
      transactionId: true,
      counterDebtId: true,
      amount: true,
      currency: true,
      balanceBefore: true,
      balanceAfter: true,
      debtVersion: true,
      occurredAt: true,
      createdAt: true,
      transaction: {
        select: {
          amountInDefaultCurrency: true,
          exchangeRateToDefault: true,
          valuationCurrency: true,
          amountInValuationCurrency: true,
          economicAmountInValuationCurrency: true,
          exchangeRateToValuation: true,
          valuationRateAt: true,
        },
      },
    },
  });
  return receipts.map((row) => ({
    ref: row.id,
    debtRef: row.debtId,
    transactionRef: row.transactionId,
    ...(row.counterDebtId ? { counterDebtRef: row.counterDebtId } : {}),
    amount: row.amount.toString(),
    currency: row.currency,
    balanceBefore: row.balanceBefore.toString(),
    balanceAfter: row.balanceAfter.toString(),
    ...(row.debtVersion == null ? {} : { debtVersion: row.debtVersion }),
    occurredAt: row.occurredAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    ...(row.transaction
      ? {
          valuation: {
            amountInDefaultCurrency:
              row.transaction.amountInDefaultCurrency.toString(),
            exchangeRateToDefault:
              row.transaction.exchangeRateToDefault.toString(),
            valuationCurrency: row.transaction.valuationCurrency,
            amountInValuationCurrency:
              row.transaction.amountInValuationCurrency?.toString() ?? null,
            economicAmountInValuationCurrency:
              row.transaction.economicAmountInValuationCurrency?.toString() ??
              null,
            exchangeRateToValuation:
              row.transaction.exchangeRateToValuation?.toString() ?? null,
            valuationRateAt:
              row.transaction.valuationRateAt?.toISOString() ?? null,
          },
        }
      : {}),
  }));
}

export type FinanceSettlementCommandProof = Awaited<
  ReturnType<typeof readFinanceSettlementCommandProof>
>[number];

/** Private rollback storage only. Public documents contain settlement facts. */
export function readFinanceSettlementCommandProof(
  tx: Prisma.TransactionClient,
  profileId: string,
) {
  return tx.financeDebtSettlementReceipt.findMany({
    where: { profileId },
    select: {
      id: true,
      clientCommandId: true,
      requestFingerprint: true,
      response: true,
    },
  });
}

export async function writeFinanceSettlementHistory(input: {
  tx: Prisma.TransactionClient;
  profileId: string;
  history: ConsumerFinanceImportDebtSettlement[];
  debtIds: ReadonlyMap<string, string>;
  accountIds: ReadonlyMap<string, string>;
  transactionIds: ReadonlyMap<string, string>;
  commandProof?: FinanceSettlementCommandProof[];
  signal: AbortSignal;
}) {
  const proofById = new Map(input.commandProof?.map((row) => [row.id, row]));
  const rows = input.history.map(
    (entry): Prisma.FinanceDebtSettlementReceiptCreateManyInput => {
      const proof = proofById.get(entry.ref);
      const id = randomUUID();
      const debtId = input.debtIds.get(entry.debtRef)!;
      const transactionId = entry.transactionRef
        ? input.transactionIds.get(entry.transactionRef)!
        : null;
      const saved = proof?.response as
        | ConsumerFinanceDebtSettlement
        | null
        | undefined;
      const response = saved
        ? {
            ...saved,
            debt: {
              ...saved.debt,
              id: debtId,
              accountId: input.accountIds.get(saved.debt.accountId)!,
              account: {
                ...saved.debt.account,
                id: input.accountIds.get(saved.debt.accountId)!,
              },
              originTransactionId: saved.debt.originTransactionId
                ? input.transactionIds.get(saved.debt.originTransactionId)!
                : null,
              settlementTransactionId: saved.debt.settlementTransactionId
                ? transactionId
                : null,
            },
            transaction: {
              ...saved.transaction,
              id: transactionId,
              accountId: input.accountIds.get(saved.transaction.accountId)!,
              ...(saved.transaction.account
                ? {
                    account: {
                      ...saved.transaction.account,
                      id: input.accountIds.get(saved.transaction.accountId)!,
                    },
                  }
                : {}),
              debtSettlementDebtId: debtId,
            },
          }
        : Prisma.JsonNull;
      return {
        id,
        profileId: input.profileId,
        debtId,
        transactionId,
        counterDebtId: entry.counterDebtRef
          ? input.debtIds.get(entry.counterDebtRef)!
          : null,
        clientCommandId:
          proof?.clientCommandId ??
          `${IMPORTED_SETTLEMENT_COMMAND_PREFIX}${id}`,
        requestFingerprint:
          proof?.requestFingerprint ??
          financeRequestFingerprint({ importedSettlementId: id }),
        response: response as Prisma.InputJsonValue | typeof Prisma.JsonNull,
        amount: entry.amount,
        currency: entry.currency,
        balanceBefore: entry.balanceBefore,
        balanceAfter: entry.balanceAfter,
        debtVersion: entry.debtVersion,
        occurredAt: new Date(entry.occurredAt),
        createdAt: new Date(entry.createdAt),
      };
    },
  );
  for (let offset = 0; offset < rows.length; offset += 250) {
    input.signal.throwIfAborted();
    await input.tx.financeDebtSettlementReceipt.createMany({
      data: rows.slice(offset, offset + 250),
    });
  }
  return rows.length;
}
