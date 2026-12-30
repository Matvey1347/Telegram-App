import { Prisma } from '@prisma/client';
import { BadRequestException, ConflictException, Logger } from '@nestjs/common';
import { validateFinanceImportDocument } from '@consumer-finance/api/portability/finance-import-validator';
import type {
  ConsumerFinanceImportDocument,
  ConsumerFinanceImportDocumentV1,
} from '@telegram-system/shared';
import type { PrismaService } from '@api/prisma/prisma.service';
import {
  financeDocumentCounts,
  financeDocumentRecordCount,
  pruneFinanceExportHistory,
} from '@consumer-finance/api/portability/finance-portability-history';
import { readFinanceSettlementHistory } from '@consumer-finance/api/portability/finance-portability-settlements';

const exportLogger = new Logger('FinanceExport');

// Unknown object keys can contain user input. Log only known schema paths.
function exportValidationPath(value: unknown): string {
  if (typeof value !== 'string') return 'data';
  const known = /^data\.(transactions|debtGrowths)\[(\d+)\]\.(recurringPaymentRef|transactionRef)$/.exec(value);
  return known ? value : 'data';
}

const iso = (value: Date | null) => value?.toISOString() ?? null;
const decimal = (value: Prisma.Decimal) => value.toString();

/** A user-triggered snapshot directly accepted by the versioned importer. */
export async function financeDataSnapshot(
  prisma: Prisma.TransactionClient,
  profileId: string,
): Promise<ConsumerFinanceImportDocument> {
  const [
    profile,
    accounts,
    categories,
    transactions,
    transfers,
    limits,
    reminders,
    savingsGoals,
    savingsMovements,
    investments,
    investmentCashFlows,
    investmentValuations,
    debts,
    regularPayments,
    debtGrowths,
    merchantMappings,
  ] = await Promise.all([
    prisma.financeProfile.findUniqueOrThrow({
      where: { id: profileId },
      select: {
        defaultCurrency: true,
        timezone: true,
        locale: true,
        displayName: true,
        defaultExpenseCategoryId: true,
        defaultIncomeCategoryId: true,
      },
    }),
    prisma.financeAccount.findMany({ where: { profileId } }),
    prisma.financeCategory.findMany({ where: { profileId } }),
    prisma.financeTransaction.findMany({
      where: {
        profileId,
        deletedAt: null,
        purpose: { notIn: ['INVESTMENT_CONTRIBUTION', 'INVESTMENT_RETURN'] },
      },
      include: {
        items: true,
        recurringPaymentOccurrence: { select: {
          recurringPaymentId: true, scheduledFor: true, scheduledAmount: true,
          paidAmount: true, currency: true, advancesSchedule: true,
          confirmedAt: true, futureAmountAppliedAt: true,
          configVersion: true,
        } },
      },
    }),
    prisma.financeTransfer.findMany({
      where: { profileId, deletedAt: null },
    }),
    prisma.financeSpendingLimit.findMany({ where: { profileId } }),
    prisma.financeReminder.findMany({ where: { profileId } }),
    prisma.financeSavingsGoal.findMany({ where: { profileId } }),
    prisma.financeSavingsMovement.findMany({ where: { profileId } }),
    prisma.financeInvestment.findMany({ where: { profileId } }),
    prisma.financeInvestmentCashFlow.findMany({
      where: { profileId },
      include: { transaction: { select: { amount: true } } },
    }),
    prisma.financeInvestmentValuation.findMany({ where: { profileId } }),
    prisma.financeDebt.findMany({ where: { profileId } }),
    prisma.financeRecurringPayment.findMany({ where: { profileId }, include: { revisions: { orderBy: { version: 'asc' } } } }),
    prisma.financeDebtGrowth.findMany({ where: { profileId } }),
    prisma.financeMerchantMapping.findMany({
      where: { profileId },
      select: { merchantNormalized: true, categoryId: true },
      orderBy: { merchantNormalized: 'asc' },
    }),
  ]);

  const debtIds = new Set(debts.map(({ id }) => id));
  const document: ConsumerFinanceImportDocumentV1 = {
    format: 'telegram-system.consumer-finance',
    version: 1,
    mode: 'ADD',
    settings: {
      defaultCurrency: profile.defaultCurrency,
      timezone: profile.timezone,
      ...(profile.locale === 'uk' ||
      profile.locale === 'ru' ||
      profile.locale === 'en'
        ? { locale: profile.locale }
        : {}),
      ...(profile.displayName ? { displayName: profile.displayName } : {}),
    },
    data: {
      accounts: accounts.map((row) => ({
        ref: row.id,
        name: row.name,
        emoji: row.emoji,
        type: row.type,
        currency: row.currency,
        openingBalance: decimal(row.openingBalance),
        archivedAt: iso(row.archivedAt),
      })),
      categories: categories.map((row) => ({
        ref: row.id,
        parentRef: row.parentId,
        name: row.name,
        emoji: row.emoji,
        type: row.type,
        necessity: row.necessity,
        key: row.key,
        archivedAt: iso(row.archivedAt),
        merchants: merchantMappings
          .filter((mapping) => mapping.categoryId === row.id)
          .map((mapping) => mapping.merchantNormalized),
        isDefault:
          !row.archivedAt &&
          row.id ===
            (row.type === 'EXPENSE'
              ? profile.defaultExpenseCategoryId
              : profile.defaultIncomeCategoryId),
      })),
      transactions: transactions.map((row) => ({
        ref: row.id,
        accountRef: row.accountId,
        categoryRef: row.categoryId,
        recurringPaymentRef: row.recurringPaymentOccurrence?.recurringPaymentId,
        recurringPaymentOccurrence: row.recurringPaymentOccurrence ? {
          scheduledFor: row.recurringPaymentOccurrence.scheduledFor.toISOString(),
          scheduledAmount: decimal(row.recurringPaymentOccurrence.scheduledAmount),
          paidAmount: decimal(row.recurringPaymentOccurrence.paidAmount),
          currency: row.recurringPaymentOccurrence.currency,
          advancesSchedule: row.recurringPaymentOccurrence.advancesSchedule,
          confirmedAt: row.recurringPaymentOccurrence.confirmedAt.toISOString(),
          futureAmountAppliedAt: iso(row.recurringPaymentOccurrence.futureAmountAppliedAt),
          configVersion: row.recurringPaymentOccurrence.configVersion,
        } : undefined,
        type: row.type,
        amount: decimal(row.amount),
        economicAmount: decimal(row.economicAmount ?? row.amount),
        purpose:
          row.purpose === 'INVESTMENT_CONTRIBUTION' ||
          row.purpose === 'INVESTMENT_RETURN'
            ? 'ORDINARY'
            : row.purpose,
        necessity: row.necessity ?? 'UNSPECIFIED',
        occurredAt: row.occurredAt.toISOString(),
        description: row.description,
        merchantDisplay: row.merchantDisplay,
        source: row.source,
        ...(row.refundOfId && row.refundParticipant && row.refundAmountInExpenseCurrency ? {
          refund: {
            expenseRef: row.refundOfId,
            participant: row.refundParticipant,
            ...(row.refundDebtId && debtIds.has(row.refundDebtId) ? { debtRef: row.refundDebtId } : {}),
            amountInExpenseCurrency: decimal(row.refundAmountInExpenseCurrency),
            ...(row.refundShare ? { share: decimal(row.refundShare) } : {}),
          },
        } : {}),
        items: row.items.map((item) => ({
          displayName: item.displayName,
          quantity: item.quantity?.toString() ?? null,
          unitPrice: item.unitPrice?.toString() ?? null,
          totalAmount: decimal(item.totalAmount),
          categoryRef: item.categoryId,
          metadata: (item.metadata as Record<string, unknown> | null) ?? null,
        })),
      })),
      transfers: transfers.map((row) => ({
        ref: row.id,
        fromAccountRef: row.fromAccountId,
        toAccountRef: row.toAccountId,
        fromAmount: decimal(row.fromAmount),
        toAmount: decimal(row.toAmount),
        occurredAt: row.occurredAt.toISOString(),
        description: row.description,
      })),
      limits: limits.map((row) => ({
        ref: row.id,
        categoryRef: row.categoryId,
        amount: decimal(row.amount),
        currency: row.currency,
      })),
      reminders: reminders.map((row) => ({
        ref: row.id,
        name: row.name,
        amount: decimal(row.amount),
        currency: row.currency,
        dayOfMonth: row.dayOfMonth,
        reminderOffsetMinutes: row.reminderOffsetMinutes,
        nextOccurrenceAt: row.nextOccurrenceAt.toISOString(),
        enabled: row.enabled,
      })),
      debts: debts.map((row) => ({
        ref: row.id,
        accountRef: row.accountId,
        settlementTransactionRef: row.settlementTransactionId,
        direction: row.direction,
        status: row.status,
        name: row.name,
        amount: decimal(row.amount),
        dueAt: row.dueAt.toISOString(),
        scheduleTimezone: row.scheduleTimezone,
        note: row.note,
        settledAt: iso(row.settledAt),
      })),
      regularPayments: regularPayments.map((row) => ({
        ref: row.id,
        accountRef: row.accountId,
        categoryRef: row.categoryId,
        name: row.name,
        emoji: row.emoji,
        version: row.version,
        revisions: row.revisions.map((revision) => ({
          version: revision.version, kind: revision.kind, name: revision.name,
          amount: decimal(revision.amount), currency: revision.currency,
          accountId: revision.accountId, accountName: revision.accountName, accountEmoji: revision.accountEmoji,
          categoryId: revision.categoryId, categoryName: revision.categoryName, categoryKey: revision.categoryKey,
          recurrence: revision.recurrence, intervalCount: revision.intervalCount,
          anchorDay: revision.anchorDay, anchorMonth: revision.anchorMonth,
          nextOccurrenceAt: revision.nextOccurrenceAt.toISOString(), scheduleTimezone: revision.scheduleTimezone,
          note: revision.note, necessity: revision.necessity, status: revision.status,
          effectiveAt: revision.effectiveAt.toISOString(),
        })),
        amount: decimal(row.amount),
        recurrence: row.recurrence,
        intervalCount: row.intervalCount,
        anchorDay: row.anchorDay,
        anchorMonth: row.anchorMonth,
        nextOccurrenceAt: row.nextOccurrenceAt.toISOString(),
        scheduleTimezone: row.scheduleTimezone,
        note: row.note,
        status: row.status,
        necessity: row.necessity,
      })),
      savingsGoals: savingsGoals.map((row) => ({
        ref: row.id,
        name: row.name,
        targetAmount: decimal(row.targetAmount),
        initialAmount: decimal(row.legacyUnlinkedAmount),
        currency: row.currency,
        targetDate: iso(row.targetDate),
        note: row.note,
        status: row.status,
      })),
      savingsMovements: savingsMovements.map((row) => ({
        ref: row.id,
        accountRef: row.accountId,
        fromGoalRef: row.fromGoalId,
        toGoalRef: row.toGoalId,
        linkedTransferRef: row.linkedTransferId,
        kind: row.kind,
        amount: decimal(row.amount),
        occurredAt: row.occurredAt.toISOString(),
        note: row.note,
      })),
      investments: investments.map((row) => ({
        ref: row.id,
        name: row.name,
        description: row.description,
        type: row.type,
        customTypeName: row.customTypeName,
        customTypeEmoji: row.customTypeEmoji,
        currency: row.currency,
        status: row.status,
        startedAt: row.startedAt.toISOString(),
        closedAt: iso(row.closedAt),
      })),
      investmentCashFlows: investmentCashFlows.map((row) => ({
        ref: row.id,
        investmentRef: row.investmentId,
        accountRef: row.accountId,
        kind: row.kind,
        amount: decimal(row.transaction.amount),
        occurredAt: row.occurredAt.toISOString(),
        note: row.note,
      })),
      investmentValuations: investmentValuations.map((row) => ({
        ref: row.id,
        investmentRef: row.investmentId,
        value: decimal(row.value),
        valuedAt: row.valuedAt.toISOString(),
        createdAt: row.createdAt.toISOString(),
        correctsRef: row.correctsValuationId,
        note: row.note,
      })),
    },
  };
  if (!debts.length) return document;

  const debtSettlementHistory = await readFinanceSettlementHistory(
    prisma,
    profileId,
  );
  return {
    ...document,
    version: 2,
    data: {
      ...document.data,
      debts: document.data.debts?.map((row, index) => ({
        ...row,
        originTransactionRef: debts[index].originTransactionId,
        emoji: debts[index].emoji,
        version: debts[index].version,
      })),
      debtSettlementHistory,
      debtGrowths: debtGrowths.map((row) => ({
        ref: row.id,
        debtRef: row.debtId,
        transactionRef: row.transactionId,
        amount: decimal(row.amount),
        ...(row.debtVersion == null ? {} : { debtVersion: row.debtVersion }),
        ...(row.reversedDebtVersion == null ? {} : { reversedDebtVersion: row.reversedDebtVersion }),
        createdAt: row.createdAt.toISOString(),
      })),
    },
  };
}

export function exportFinanceData(prisma: PrismaService, profileId: string) {
  return prisma.$transaction(
    async (tx) => {
      const document = await financeDataSnapshot(tx, profileId);
      if (document.version === 2 && document.data.debtGrowths?.length) {
        try {
          validateFinanceImportDocument(document, { allowHistoricalAmountMismatch: true });
        } catch (cause) {
          const detail = cause instanceof BadRequestException ? cause.getResponse() : null;
          if (detail && typeof detail === 'object' && 'code' in detail && detail.code === 'FINANCE_IMPORT_INVALID') {
            exportLogger.warn({ code: 'FINANCE_IMPORT_INVALID', path: exportValidationPath('path' in detail ? detail.path : null) });
          }
          throw new ConflictException(
            'Finance debt growth cannot be exported as a restorable backup',
            { cause },
          );
        }
      }
      const counts = financeDocumentCounts(document);
      await tx.financeDataExportReceipt.create({
        data: {
          profileId,
          formatVersion: document.version,
          exportedCount: financeDocumentRecordCount(counts),
          counts,
        },
      });
      await pruneFinanceExportHistory(tx, profileId);
      return document;
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      maxWait: 5_000,
      timeout: 30_000,
    },
  );
}
