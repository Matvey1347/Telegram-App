import { promisify } from 'util';
import { gzip, gunzip } from 'zlib';
import type { Prisma } from '@prisma/client';
import type {
  ConsumerFinanceImportDocument,
  ConsumerFinanceImportResult,
  ConsumerFinanceImportSection,
} from '@telegram-system/shared';
import type { FinanceSettlementCommandProof } from '@consumer-finance/api/portability/finance-portability-settlements';
import type { FinanceCategoryPreferences } from '@consumer-finance/api/portability/finance-import-category-preferences';

const IMPORT_SECTIONS = [
  'accounts',
  'categories',
  'transactions',
  'transfers',
  'limits',
  'reminders',
  'debts',
  'debtSettlementHistory',
  'debtGrowths',
  'regularPayments',
  'savingsGoals',
  'savingsMovements',
  'investments',
  'investmentCashFlows',
  'investmentValuations',
] as const satisfies ReadonlyArray<
  Exclude<ConsumerFinanceImportSection, 'document'>
>;
const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

export const FINANCE_ROLLBACK_SNAPSHOT_LIMIT = 5;
export const FINANCE_EXPORT_HISTORY_LIMIT = 100;

export function financeDocumentCounts(
  document: ConsumerFinanceImportDocument,
): ConsumerFinanceImportResult['counts'] {
  const counts: ConsumerFinanceImportResult['counts'] = {};
  for (const section of IMPORT_SECTIONS) {
    if (section === 'debtSettlementHistory' || section === 'debtGrowths') {
      const count =
        document.version === 2 ? (document.data[section]?.length ?? 0) : 0;
      if (count) counts[section] = count;
      continue;
    }
    const count = document.data[section]?.length ?? 0;
    if (count) counts[section] = count;
  }
  return counts;
}

export function financeDocumentRecordCount(
  counts: ConsumerFinanceImportResult['counts'],
) {
  return Object.values(counts).reduce(
    (total, count) => total + (count ?? 0),
    0,
  );
}

export async function encodeFinanceRollbackSnapshot(
  document: ConsumerFinanceImportDocument,
  commandProof?: FinanceSettlementCommandProof[],
  categoryPreferences?: FinanceCategoryPreferences,
): Promise<Uint8Array<ArrayBuffer>> {
  const contents =
    commandProof === undefined && categoryPreferences === undefined
      ? document
      : { document, commandProof: commandProof ?? [], ...(categoryPreferences === undefined ? {} : { categoryPreferences }) };
  return Uint8Array.from(
    await gzipAsync(Buffer.from(JSON.stringify(contents), 'utf8')),
  );
}

export async function decodeFinanceRollbackSnapshot(snapshot: Uint8Array) {
  return JSON.parse((await gunzipAsync(snapshot)).toString('utf8')) as unknown;
}

export function financeRollbackContents(value: unknown): {
  document: unknown;
  commandProof?: FinanceSettlementCommandProof[];
  categoryPreferences?: FinanceCategoryPreferences;
} {
  if (typeof value !== 'object' || value === null || !('document' in value)) {
    return { document: value };
  }
  if (!('commandProof' in value) || !Array.isArray(value.commandProof)) {
    throw new Error('Invalid stored Finance rollback snapshot');
  }
  let categoryPreferences: FinanceCategoryPreferences | undefined;
  if ('categoryPreferences' in value) {
    const prefs = value.categoryPreferences;
    if (!prefs || typeof prefs !== 'object' || !('mappings' in prefs) || !Array.isArray(prefs.mappings) ||
      !('defaultExpenseCategoryId' in prefs) || !('defaultIncomeCategoryId' in prefs) ||
      ![prefs.defaultExpenseCategoryId, prefs.defaultIncomeCategoryId].every((id) => id === null || typeof id === 'string') ||
      !prefs.mappings.every((row: unknown) => row && typeof row === 'object' && 'merchantNormalized' in row && typeof row.merchantNormalized === 'string' && 'categoryId' in row && typeof row.categoryId === 'string')) {
      throw new Error('Invalid stored Finance rollback snapshot');
    }
    categoryPreferences = prefs as FinanceCategoryPreferences;
  }
  return {
    document: value.document,
    commandProof: value.commandProof as FinanceSettlementCommandProof[],
    ...(categoryPreferences ? { categoryPreferences } : {}),
  };
}

export async function pruneFinanceRollbackSnapshots(
  tx: Prisma.TransactionClient,
  profileId: string,
) {
  const stale = await tx.financeDataImportReceipt.findMany({
    where: { profileId, rollbackSnapshot: { not: null } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    skip: FINANCE_ROLLBACK_SNAPSHOT_LIMIT,
    select: { id: true },
  });
  if (!stale.length) return;
  await tx.financeDataImportReceipt.updateMany({
    where: { profileId, id: { in: stale.map(({ id }) => id) } },
    data: { rollbackSnapshot: null },
  });
}

export async function pruneFinanceExportHistory(
  tx: Prisma.TransactionClient,
  profileId: string,
) {
  const stale = await tx.financeDataExportReceipt.findMany({
    where: { profileId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    skip: FINANCE_EXPORT_HISTORY_LIMIT,
    select: { id: true },
  });
  if (!stale.length) return;
  await tx.financeDataExportReceipt.deleteMany({
    where: { profileId, id: { in: stale.map(({ id }) => id) } },
  });
}
