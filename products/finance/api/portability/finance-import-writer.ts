import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import type {
  ConsumerFinanceImportDocument,
  ConsumerFinanceImportProgress,
  ConsumerFinanceImportResult,
} from '@telegram-system/shared';
import type { TelegramBotDeliveryWriterPort } from '@api/domains/telegram/telegram-bots/core/telegram-bot-delivery-writer';
import type { FinanceObligationPresentationPort } from '@consumer-finance/api/obligations/finance-obligation-presentation.port';
import { financeRequestFingerprint } from '@consumer-finance/api/assets/finance-asset-idempotency';
import type {
  FinanceImportRates,
  FinanceImportTransactionRates,
} from '@consumer-finance/api/portability/finance-import-rates';
import { normalizeFinanceMerchant } from '@consumer-finance/api/ledger/finance-merchant-mapping';
import { pruneFinanceRollbackSnapshots } from '@consumer-finance/api/portability/finance-portability-history';
import { writeFinanceAssetImport } from '@consumer-finance/api/portability/finance-import-asset-writer';
import { writeFinanceObligationImport } from '@consumer-finance/api/portability/finance-import-obligation-writer';
import { clearFinanceDataForReplacement } from '@consumer-finance/api/portability/finance-import-replace';
import { importFinanceCategoryPreferences, preservedFinanceCategoryIds, type FinanceCategoryPreferences } from '@consumer-finance/api/portability/finance-import-category-preferences';
import {
  type FinanceSettlementCommandProof,
  financeSettlementValuations,
  writeFinanceSettlementHistory,
} from '@consumer-finance/api/portability/finance-portability-settlements';

type Progress = (
  item: ConsumerFinanceImportProgress,
  current: number,
  total: number,
) => void;
type Tx = Prisma.TransactionClient;
const TOTAL_STEPS = 15;

function idMap(rows: ReadonlyArray<{ ref: string }>) {
  return new Map<string, string>(rows.map((row) => [row.ref, randomUUID()]));
}

function decimal(value: string | undefined, fallback = '0') {
  return new Prisma.Decimal(value ?? fallback);
}

function optionalDate(value: string | null | undefined) {
  return value ? new Date(value) : null;
}

function stopIfAborted(signal: AbortSignal) {
  if (!signal.aborted) return;
  const error = new Error('Import cancelled');
  error.name = 'AbortError';
  throw error;
}

function report(
  onProgress: Progress,
  section: ConsumerFinanceImportProgress['section'],
  processed: number,
  current: number,
) {
  onProgress(
    { phase: 'IMPORTING', section, processed, total: processed },
    current,
    TOTAL_STEPS,
  );
}

export async function writeFinanceImport(input: {
  tx: Tx;
  profileId: string;
  document: ConsumerFinanceImportDocument;
  rates: FinanceImportRates;
  fingerprint: string;
  idempotentReplacement?: boolean;
  rollbackSnapshot: Uint8Array<ArrayBuffer>;
  operation?: 'IMPORT' | 'ROLLBACK';
  sourceFileName?: string | null;
  rollbackOfId?: string | null;
  settlementCommandProof?: FinanceSettlementCommandProof[];
  restoredCategoryPreferences?: FinanceCategoryPreferences;
  initialWarnings?: string[];
  onProgress: Progress;
  signal: AbortSignal;
  delivery: TelegramBotDeliveryWriterPort;
  presentation: FinanceObligationPresentationPort;
}): Promise<{
  result: ConsumerFinanceImportResult;
  scheduledAt: Date[];
}> {
  const {
    tx,
    profileId,
    document,
    rates,
    fingerprint,
    idempotentReplacement = false,
    rollbackSnapshot,
    operation = 'IMPORT',
    sourceFileName = null,
    rollbackOfId = null,
    settlementCommandProof,
    restoredCategoryPreferences,
    initialWarnings = [],
    onProgress,
    signal,
    delivery,
    presentation,
  } = input;
  const data = document.data;
  const accounts = data.accounts ?? [];
  const categories = data.categories ?? [];
  const transactions = data.transactions ?? [];
  const transfers = data.transfers ?? [];
  const limits = data.limits ?? [];
  const counts: ConsumerFinanceImportResult['counts'] = {};
  const warnings: string[] = [...initialWarnings];

  if (document.mode === 'ADD' || idempotentReplacement) {
    const duplicate = await tx.financeDataImportReceipt.findUnique({
      where: {
        profileId_requestFingerprint: {
          profileId,
          requestFingerprint: fingerprint,
        },
      },
    });
    if (duplicate) {
      return {
        result: {
          importId: duplicate.id,
          duplicate: true,
          imported: duplicate.importedCount,
          counts: duplicate.counts as ConsumerFinanceImportResult['counts'],
          warnings: duplicate.warnings as string[],
        },
        scheduledAt: [],
      };
    }
  }
  stopIfAborted(signal);

  const preservedCategoryIds = document.mode === 'REPLACE'
    ? await preservedFinanceCategoryIds(tx, profileId, document, restoredCategoryPreferences)
    : new Map<string, string>();
  if (document.mode === 'REPLACE') {
    await clearFinanceDataForReplacement(tx, profileId);
    warnings.push('Existing Finance data was replaced before import.');
    stopIfAborted(signal);
  }

  if (document.settings) {
    await tx.financeProfile.update({
      where: { id: profileId },
      data: {
        ...(document.settings.defaultCurrency
          ? { defaultCurrency: document.settings.defaultCurrency }
          : {}),
        ...(document.settings.timezone
          ? { timezone: document.settings.timezone }
          : {}),
        ...(document.settings.locale
          ? { locale: document.settings.locale }
          : {}),
        ...(document.settings.displayName
          ? { displayName: document.settings.displayName.trim() }
          : {}),
      },
    });
  }
  report(onProgress, 'document', document.settings ? 1 : 0, 1);

  const accountIds = idMap(accounts);
  await tx.financeAccount.createMany({
    data: accounts.map((row) => ({
      id: accountIds.get(row.ref)!,
      profileId,
      name: row.name.trim(),
      emoji: row.emoji?.trim() || null,
      type: row.type,
      currency: row.currency,
      openingBalance: decimal(row.openingBalance),
      archivedAt: optionalDate(row.archivedAt),
    })),
  });
  counts.accounts = accounts.length;
  report(onProgress, 'accounts', accounts.length, 2);
  stopIfAborted(signal);

  const categoryIds = idMap(categories);
  for (const [ref, id] of preservedCategoryIds) categoryIds.set(ref, id);
  const keyedCategories = categories.filter((row) => row.key);
  if (keyedCategories.length) {
    const existing = await tx.financeCategory.findMany({
      where: {
        profileId,
        OR: keyedCategories.map((row) => ({ type: row.type, key: row.key! })),
      },
      select: { id: true, type: true, key: true },
    });
    for (const row of existing) {
      const source = keyedCategories.find(
        (item) => item.type === row.type && item.key === row.key,
      );
      if (source) categoryIds.set(source.ref, row.id);
    }
  }
  const existingCategoryIds = new Set(
    (
      await tx.financeCategory.findMany({
        where: { profileId, id: { in: [...categoryIds.values()] } },
        select: { id: true },
      })
    ).map((row) => row.id),
  );
  const createdCategories = await tx.financeCategory.createMany({
    data: categories
      .filter((row) => !existingCategoryIds.has(categoryIds.get(row.ref)!))
      .map((row) => ({
        id: categoryIds.get(row.ref)!,
        profileId,
        parentId: row.parentRef ? categoryIds.get(row.parentRef)! : null,
        name: row.name.trim(),
        emoji: row.emoji?.trim() || null,
        type: row.type,
        necessity: row.necessity ?? 'UNSPECIFIED',
        key: row.key?.trim() || null,
        archivedAt: optionalDate(row.archivedAt),
      })),
  });
  if (restoredCategoryPreferences) {
    const snapshotCategoryRefs = new Set((document.data.categories ?? []).map((row) => row.ref));
    if ([restoredCategoryPreferences.defaultExpenseCategoryId, restoredCategoryPreferences.defaultIncomeCategoryId,
      ...restoredCategoryPreferences.mappings.map((row) => row.categoryId)].some((id) => id && !snapshotCategoryRefs.has(id))) {
      warnings.push('The restored snapshot contains category preferences that were already broken.');
    }
    await tx.financeMerchantMapping.deleteMany({ where: { profileId } });
    await tx.financeMerchantMapping.createMany({
      data: restoredCategoryPreferences.mappings.map((row) => ({ ...row, profileId })),
    });
    await tx.financeProfile.update({
      where: { id: profileId },
      data: {
        defaultExpenseCategoryId: restoredCategoryPreferences.defaultExpenseCategoryId,
        defaultIncomeCategoryId: restoredCategoryPreferences.defaultIncomeCategoryId,
      },
    });
  } else await importFinanceCategoryPreferences(tx, profileId, document, categoryIds);
  counts.categories = createdCategories.count;
  if (existingCategoryIds.size)
    warnings.push(
      `${existingCategoryIds.size} system categories were reused by key.`,
    );
  report(onProgress, 'categories', categories.length, 3);
  stopIfAborted(signal);

  const transactionIds = idMap(transactions);
  const debtIds = idMap(document.data.debts ?? []);
  const preservedValuations = financeSettlementValuations(document);
  const accountByRef = new Map(accounts.map((row) => [row.ref, row]));
  const categoryByRef = new Map(categories.map((row) => [row.ref, row]));
  await tx.financeTransaction.createMany({
    data: [...transactions.filter((row) => !row.refund), ...transactions.filter((row) => row.refund)].map((row) => {
      const account = accountByRef.get(row.accountRef)!;
      const category = row.categoryRef
        ? categoryByRef.get(row.categoryRef)
        : null;
      const preserved = preservedValuations.get(row.ref);
      const amount = decimal(row.amount);
      const purpose = row.purpose ?? ('ORDINARY' as const);
      const economicAmount =
        purpose === 'ORDINARY'
          ? decimal(row.economicAmount ?? row.amount)
          : new Prisma.Decimal(0);
      return {
        id: transactionIds.get(row.ref)!,
        profileId,
        accountId: accountIds.get(row.accountRef)!,
        categoryId: row.categoryRef ? categoryIds.get(row.categoryRef)! : null,
        type: row.type,
        purpose,
        amount,
        economicAmount,
        ...(row.refund ? {
          refundOfId: transactionIds.get(row.refund.expenseRef)!,
          refundParticipant: row.refund.participant.trim(),
          refundDebtId: row.refund.debtRef ? debtIds.get(row.refund.debtRef) : undefined,
          refundAmountInExpenseCurrency: decimal(row.refund.amountInExpenseCurrency),
          refundShare: row.refund.share ? decimal(row.refund.share) : undefined,
        } : {}),
        currency: account.currency,
        ...(preserved
          ? {
              ...preserved,
              valuationRateAt: optionalDate(preserved.valuationRateAt),
            }
          : financeImportedValuation(
              amount,
              economicAmount,
              rates.transactions.get(row.ref)!,
            )),
        occurredAt: new Date(row.occurredAt),
        description: row.description?.trim() || null,
        merchantDisplay: row.merchantDisplay?.trim() || null,
        merchantNormalized: normalizeFinanceMerchant(row.merchantDisplay || row.description || '') || null,
        source: row.source ?? ('MINI_APP' as const),
        necessity:
          row.type === 'EXPENSE' && purpose === 'ORDINARY'
            ? (row.necessity ?? category?.necessity ?? 'UNSPECIFIED')
            : 'UNSPECIFIED',
      };
    }),
  });
  const transactionItems = transactions.flatMap((row) => {
    const account = accountByRef.get(row.accountRef)!;
    return (row.items ?? []).map((item) => ({
      transactionId: transactionIds.get(row.ref)!,
      displayName: item.displayName.trim(),
      quantity: item.quantity ? decimal(item.quantity) : null,
      unitPrice: item.unitPrice ? decimal(item.unitPrice) : null,
      totalAmount: decimal(item.totalAmount),
      currency: account.currency,
      categoryId: item.categoryRef ? categoryIds.get(item.categoryRef)! : null,
      metadata: (item.metadata ?? undefined) as
        | Prisma.InputJsonValue
        | undefined,
    }));
  });
  await tx.financeTransactionItem.createMany({ data: transactionItems });
  counts.transactions = transactions.length;
  report(onProgress, 'transactions', transactions.length, 4);
  stopIfAborted(signal);

  const transferIds = idMap(transfers);
  await tx.financeTransfer.createMany({
    data: transfers.map((row) => {
      const from = accountByRef.get(row.fromAccountRef)!;
      const to = accountByRef.get(row.toAccountRef)!;
      return {
        id: transferIds.get(row.ref)!,
        profileId,
        fromAccountId: accountIds.get(row.fromAccountRef)!,
        toAccountId: accountIds.get(row.toAccountRef)!,
        fromAmount: decimal(row.fromAmount),
        fromCurrency: from.currency,
        toAmount: decimal(row.toAmount),
        toCurrency: to.currency,
        exchangeRate: decimal(row.toAmount).div(row.fromAmount),
        occurredAt: new Date(row.occurredAt),
        description: row.description?.trim() || null,
      };
    }),
  });
  counts.transfers = transfers.length;
  report(onProgress, 'transfers', transfers.length, 5);
  stopIfAborted(signal);

  const createdLimits = await tx.financeSpendingLimit.createMany({
    data: limits.map((row) => ({
      profileId,
      categoryId: categoryIds.get(row.categoryRef)!,
      period: 'MONTH' as const,
      amount: decimal(row.amount),
      currency: row.currency,
    })),
    skipDuplicates: true,
  });
  counts.limits = createdLimits.count;
  if (createdLimits.count !== limits.length)
    warnings.push(
      `${limits.length - createdLimits.count} existing monthly budgets were kept unchanged.`,
    );
  report(onProgress, 'limits', limits.length, 6);

  const obligations = await writeFinanceObligationImport({
    tx,
    profileId,
    document,
    accountIds,
    categoryIds,
    transactionIds,
    debtIds,
    delivery,
    presentation,
    onProgress,
    signal,
  });
  Object.assign(counts, obligations.counts);
  stopIfAborted(signal);
  if (document.version === 2 && document.data.debtSettlementHistory?.length) {
    const restored = await writeFinanceSettlementHistory({
      tx,
      profileId,
      history: document.data.debtSettlementHistory,
      accountIds,
      debtIds: obligations.debtIds,
      transactionIds,
      commandProof: settlementCommandProof,
      signal,
    });
    counts.debtSettlementHistory = restored;
    report(onProgress, 'debtSettlementHistory', restored, 9);
  }

  if (document.version === 2 && document.data.debtGrowths?.length) {
    await tx.financeDebtGrowth.createMany({
      data: document.data.debtGrowths.map((row) => ({
        profileId,
        debtId: obligations.debtIds.get(row.debtRef)!,
        transactionId: row.transactionRef === null ? null : transactionIds.get(row.transactionRef)!,
        amount: new Prisma.Decimal(row.amount),
        debtVersion: row.debtVersion,
        reversedDebtVersion: row.reversedDebtVersion,
        createdAt: new Date(row.createdAt),
      })),
    });
    counts.debtGrowths = document.data.debtGrowths.length;
  }

  Object.assign(
    counts,
    await writeFinanceAssetImport({
      tx,
      profileId,
      document,
      rates,
      fingerprint,
      accountIds,
      transferIds,
      onProgress,
      signal,
    }),
  );

  const imported = Object.values(counts).reduce(
    (sum, count) => sum + (count ?? 0),
    0,
  );
  const receiptFingerprint =
    operation === 'IMPORT' && (document.mode === 'ADD' || idempotentReplacement)
      ? fingerprint
      : financeRequestFingerprint({
          fingerprint,
          operation,
          runId: randomUUID(),
        });
  const receipt = await tx.financeDataImportReceipt.create({
    data: {
      profileId,
      requestFingerprint: receiptFingerprint,
      operation,
      mode: document.mode,
      sourceFileName,
      formatVersion: document.version,
      importedCount: imported,
      counts,
      warnings,
      rollbackSnapshot,
      rollbackOfId,
    },
  });
  await pruneFinanceRollbackSnapshots(tx, profileId);
  onProgress(
    {
      phase: 'FINALIZING',
      section: 'document',
      processed: imported,
      total: imported,
    },
    15,
    TOTAL_STEPS,
  );
  return {
    result: {
      importId: receipt.id,
      duplicate: false,
      imported,
      counts,
      warnings,
    },
    scheduledAt: obligations.scheduledAt,
  };
}

function financeImportedValuation(
  amount: Prisma.Decimal,
  economicAmount: Prisma.Decimal,
  snapshot: FinanceImportTransactionRates,
) {
  return {
    amountInDefaultCurrency: amount
      .mul(snapshot.default.rate)
      .toDecimalPlaces(8),
    exchangeRateToDefault: decimal(snapshot.default.rate),
    valuationCurrency: 'USD',
    amountInValuationCurrency: amount.mul(snapshot.usd.rate).toDecimalPlaces(8),
    economicAmountInValuationCurrency: economicAmount
      .mul(snapshot.usd.rate)
      .toDecimalPlaces(8),
    exchangeRateToValuation: decimal(snapshot.usd.rate),
    valuationRateAt: snapshot.usd.rateAt,
  };
}
