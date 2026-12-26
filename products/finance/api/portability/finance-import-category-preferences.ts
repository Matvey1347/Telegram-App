import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { ConsumerFinanceImportDocument } from '@telegram-system/shared';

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
  const profile = saved ?? await readFinanceCategoryPreferences(tx, profileId);
  const ids = new Set([
    ...profile.mappings.map((row) => row.categoryId),
    ...(profile.defaultExpenseCategoryId ? [profile.defaultExpenseCategoryId] : []),
    ...(profile.defaultIncomeCategoryId ? [profile.defaultIncomeCategoryId] : []),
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
    // A snapshot may have captured an already-dangling preference. Restore it
    // exactly; there is no category in that snapshot to match or recreate.
    if (saved && !incoming.has(id)) continue;
    const previous = saved
      ? incoming.get(id) ?? current.get(id)
      : current.get(id) ?? incoming.get(id);
    if (!previous) return reject();
    if (id === profile.defaultExpenseCategoryId && previous.type !== 'EXPENSE') return reject();
    if (id === profile.defaultIncomeCategoryId && previous.type !== 'INCOME') return reject();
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
    if (source?.archivedAt && (id === profile.defaultExpenseCategoryId || id === profile.defaultIncomeCategoryId)) return reject();
    resolved.set(matches[0].id, id);
  }
  return resolved;
}
