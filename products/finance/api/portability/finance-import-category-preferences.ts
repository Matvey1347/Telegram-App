import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { ConsumerFinanceImportDocument } from '@telegram-system/shared';
import { normalizeFinanceMerchant } from '@consumer-finance/api/ledger/finance-merchant-mapping';
import {
  type AnyRow,
  fail,
  text,
} from '@consumer-finance/api/portability/finance-import-validation';

export type FinanceCategoryPreferences = {
  defaultExpenseCategoryId: string | null;
  defaultIncomeCategoryId: string | null;
  mappings: Array<{ merchantNormalized: string; categoryId: string }>;
};

export async function readFinanceCategoryPreferences(
  tx: Prisma.TransactionClient,
  profileId: string,
): Promise<FinanceCategoryPreferences> {
  const [profile, mappings] = await Promise.all([
    tx.financeProfile.findUniqueOrThrow({
      where: { id: profileId },
      select: { defaultExpenseCategoryId: true, defaultIncomeCategoryId: true },
    }),
    tx.financeMerchantMapping.findMany({
      where: { profileId },
      select: { merchantNormalized: true, categoryId: true },
    }),
  ]);
  return { ...profile, mappings };
}

type Category = { id: string; name: string; type: string; key?: string | null; parentId?: string | null };

function path(id: string, rows: ReadonlyMap<string, Category>): string | null {
  const parts: string[] = [];
  const seen = new Set<string>();
  let current: string | null | undefined = id;
  while (current) {
    if (seen.has(current)) return null;
    seen.add(current);
    const row = rows.get(current);
    if (!row) return null;
    parts.unshift(JSON.stringify([row.type, row.name.trim()]));
    current = row.parentId;
  }
  return JSON.stringify(parts);
}

/** Resolve preference targets without guessing when a legacy file uses other refs. */
export async function preservedFinanceCategoryIds(
  tx: Prisma.TransactionClient,
  profileId: string,
  document: ConsumerFinanceImportDocument,
  saved?: FinanceCategoryPreferences,
): Promise<Map<string, string>> {
  if (saved) {
    // A rollback restores its own snapshot exactly, with whatever was odd in it.
    const refs = new Set((document.data.categories ?? []).map((row) => row.ref));
    const saves = [saved.defaultExpenseCategoryId, saved.defaultIncomeCategoryId, ...saved.mappings.map((row) => row.categoryId)];
    return new Map(saves.flatMap((id) => (id && refs.has(id) ? [[id, id] as const] : [])));
  }
  const profile = await readFinanceCategoryPreferences(tx, profileId);
  // What the file states itself does not have to be matched with the profile.
  const carried = carriedFinanceCategoryPreferences(document);
  const defaultExpenseCategoryId = carried.defaults.EXPENSE ? null : profile.defaultExpenseCategoryId;
  const defaultIncomeCategoryId = carried.defaults.INCOME ? null : profile.defaultIncomeCategoryId;
  const ids = new Set([
    ...(carried.merchants ? [] : profile.mappings.map((row) => row.categoryId)),
    ...(defaultExpenseCategoryId ? [defaultExpenseCategoryId] : []),
    ...(defaultIncomeCategoryId ? [defaultIncomeCategoryId] : []),
  ]);
  if (!ids.size) return new Map();
  const existing = await tx.financeCategory.findMany({
    where: { profileId },
    select: { id: true, name: true, type: true, key: true, parentId: true },
  });
  const current = new Map(existing.map((row) => [row.id, row]));
  const incomingRows = (document.data.categories ?? []).map((row) => ({
    id: row.ref, name: row.name, type: row.type, key: row.key, parentId: row.parentRef,
  }));
  const incoming = new Map(incomingRows.map((row) => [row.id, row]));
  const resolved = new Map<string, string>();
  const reject = () => {
    throw new ConflictException({
      code: 'FINANCE_IMPORT_CATEGORY_PREFERENCES_UNMATCHED',
      message: 'The file must include unambiguous categories for existing preferences.',
    });
  };
  for (const id of ids) {
    const previous = current.get(id) ?? incoming.get(id);
    if (!previous) {
      // The category was lost earlier, so there is nothing left to keep.
      await forgetFinanceCategory(tx, profileId, id);
      continue;
    }
    if (id === defaultExpenseCategoryId && previous.type !== 'EXPENSE') return reject();
    if (id === defaultIncomeCategoryId && previous.type !== 'INCOME') return reject();
    const direct = incoming.get(id);
    if (direct && direct.type !== previous.type) return reject();
    let matches = direct && direct.type === previous.type ? [direct] : [];
    if (!matches.length && previous.key) {
      matches = incomingRows.filter((row) => row.type === previous.type && row.key === previous.key);
    }
    if (!matches.length) {
      const previousPath = path(id, current);
      if (!previousPath) return reject();
      if (existing.filter((row) => path(row.id, current) === previousPath).length !== 1) return reject();
      matches = incomingRows.filter((row) => !row.key && path(row.id, incoming) === previousPath);
    }
    if (matches.length !== 1 || resolved.has(matches[0].id)) return reject();
    const source = document.data.categories?.find((row) => row.ref === matches[0].id);
    if (source?.archivedAt && (id === defaultExpenseCategoryId || id === defaultIncomeCategoryId)) return reject();
    resolved.set(matches[0].id, id);
  }
  return resolved;
}

async function forgetFinanceCategory(
  tx: Prisma.TransactionClient,
  profileId: string,
  categoryId: string,
) {
  await tx.financeMerchantMapping.deleteMany({ where: { profileId, categoryId } });
  await tx.financeProfile.updateMany({
    where: { id: profileId, defaultExpenseCategoryId: categoryId },
    data: { defaultExpenseCategoryId: null },
  });
  await tx.financeProfile.updateMany({
    where: { id: profileId, defaultIncomeCategoryId: categoryId },
    data: { defaultIncomeCategoryId: null },
  });
}

/** Files made before these fields existed, or written by hand, may say nothing about preferences. */
function carriedFinanceCategoryPreferences(document: ConsumerFinanceImportDocument) {
  const rows = document.data.categories ?? [];
  const states = (type: 'EXPENSE' | 'INCOME') => rows.some((row) => row.type === type && row.isDefault !== undefined);
  return {
    merchants: rows.some((row) => row.merchants !== undefined),
    defaults: { EXPENSE: states('EXPENSE'), INCOME: states('INCOME') },
  };
}

export function validateFinanceImportCategoryPreferences(rows: AnyRow[]) {
  const merchants = new Set<string>();
  const defaults = new Set<unknown>();
  rows.forEach((row, index) => {
    const path = `data.categories[${index}]`;
    if (row.merchants !== undefined) {
      if (!Array.isArray(row.merchants)) fail(`${path}.merchants`, 'Expected an array');
      row.merchants.forEach((merchant: unknown, position: number) => {
        const merchantPath = `${path}.merchants[${position}]`;
        text(merchant, merchantPath, { max: 120 });
        const normalized = normalizeFinanceMerchant(String(merchant));
        if (merchants.has(normalized)) fail(merchantPath, 'A seller can belong to one category only');
        merchants.add(normalized);
      });
    }
    if (row.isDefault === undefined) return;
    if (typeof row.isDefault !== 'boolean') fail(`${path}.isDefault`, 'Expected true or false');
    if (!row.isDefault) return;
    if (row.archivedAt != null) fail(`${path}.isDefault`, 'An archived category cannot be the default');
    if (defaults.has(row.type)) fail(`${path}.isDefault`, 'Only one default category is allowed for each type');
    defaults.add(row.type);
  });
}

/** Replacing takes the preferences of the file; adding fills in only what the profile has not chosen. */
export async function importFinanceCategoryPreferences(
  tx: Prisma.TransactionClient,
  profileId: string,
  document: ConsumerFinanceImportDocument,
  categoryIds: ReadonlyMap<string, string>,
) {
  const carried = carriedFinanceCategoryPreferences(document);
  const carriesDefaults = carried.defaults.EXPENSE || carried.defaults.INCOME;
  if (!carried.merchants && !carriesDefaults) return;
  const rows = document.data.categories ?? [];
  const categories = await tx.financeCategory.findMany({
    where: { profileId },
    select: { id: true, archivedAt: true },
  });
  const byId = new Map(categories.map((row) => [row.id, row]));
  if (carried.merchants) {
    await tx.financeMerchantMapping.deleteMany({
      where: {
        profileId,
        ...(document.mode === 'ADD' ? { categoryId: { notIn: [...byId.keys()] } } : {}),
      },
    });
    await tx.financeMerchantMapping.createMany({
      data: rows.flatMap((row) =>
        (row.merchants ?? []).map((merchant) => ({
          profileId,
          merchantNormalized: normalizeFinanceMerchant(merchant),
          categoryId: categoryIds.get(row.ref)!,
        })),
      ),
      skipDuplicates: true,
    });
  }
  if (!carriesDefaults) return;
  const profile = await tx.financeProfile.findUniqueOrThrow({
    where: { id: profileId },
    select: { defaultExpenseCategoryId: true, defaultIncomeCategoryId: true },
  });
  const choose = (type: 'EXPENSE' | 'INCOME', chosen: string | null) => {
    if (!carried.defaults[type]) return chosen;
    if (document.mode === 'ADD' && chosen && byId.has(chosen)) return chosen;
    const row = rows.find((item) => item.isDefault && item.type === type);
    const id = row && categoryIds.get(row.ref);
    // Adding can reuse a category that the profile has archived.
    return id && !byId.get(id)?.archivedAt ? id : null;
  };
  await tx.financeProfile.update({
    where: { id: profileId },
    data: {
      defaultExpenseCategoryId: choose('EXPENSE', profile.defaultExpenseCategoryId),
      defaultIncomeCategoryId: choose('INCOME', profile.defaultIncomeCategoryId),
    },
  });
}
