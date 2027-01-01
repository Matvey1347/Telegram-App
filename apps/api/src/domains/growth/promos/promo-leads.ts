import { BadRequestException } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { acquirePostgresTransactionLock } from '../../../prisma/postgres-advisory-lock';

type Promos = Pick<
  PrismaClient | Prisma.TransactionClient,
  'promo' | 'promoLeadType'
>;

/** Serialize type catalog changes with the creation of leads promos. */
export async function lockLeadTypes(
  tx: Prisma.TransactionClient,
  workspaceId: string,
) {
  await acquirePostgresTransactionLock(tx, `promo-lead-types:${workspaceId}`);
}

/** Types already used by legacy leads creatives. */
export async function listLegacyLeadTypes(
  prisma: Pick<Promos, 'promo'>,
  workspaceId: string,
) {
  const rows = await prisma.promo.findMany({
    where: { workspaceId, isLeads: true },
    select: { leadTypes: true },
    orderBy: { createdAt: 'asc' },
  });
  return distinct(rows.flatMap((row) => row.leadTypes)).sort((a, b) =>
    a.localeCompare(b, 'ru'),
  );
}

/** Persistent types also exist before a creative is created. */
export async function listLeadTypes(prisma: Promos, workspaceId: string) {
  return [...new Set((await leadTypeNames(prisma, workspaceId)).values())].sort(
    (a, b) => a.localeCompare(b, 'ru'),
  );
}

/** Old spellings stay valid for drafts saved before a rename. */
async function leadTypeNames(prisma: Promos, workspaceId: string) {
  const [stored, legacy] = await Promise.all([
    prisma.promoLeadType.findMany({
      where: { workspaceId },
      select: { name: true, aliases: true },
    }),
    listLegacyLeadTypes(prisma, workspaceId),
  ]);
  const names = new Map<string, string>();
  for (const item of stored) {
    names.set(item.name.toLocaleLowerCase('ru'), item.name);
    for (const alias of item.aliases ?? []) names.set(alias, item.name);
  }
  for (const name of legacy) {
    const key = name.toLocaleLowerCase('ru');
    if (!names.has(key)) names.set(key, name);
  }
  return names;
}

/** Resolve a filter from a tab opened before a type was renamed. */
export async function resolveLeadTypeFilter(
  prisma: Promos,
  workspaceId: string,
  name: string,
) {
  const type = await prisma.promoLeadType.findFirst({
    where: {
      workspaceId,
      aliases: { has: name.trim().toLocaleLowerCase('ru') },
    },
    select: { name: true },
  });
  return type?.name ?? name;
}

/** One spelling per type, the first one written. */
function distinct(types: string[]) {
  const byKey = new Map<string, string>();
  for (const type of types) {
    const value = type.trim();
    const key = value.toLocaleLowerCase('ru');
    if (value && !byKey.has(key)) byKey.set(key, value);
  }
  return [...byKey.values()];
}

/**
 * The rules of the «Заливы» category, checked against what a save leaves
 * behind: not a client promo at once, and a type or a pinned client.
 */
export async function leadsFields(
  prisma: Promos,
  workspaceId: string,
  next: {
    isLeads: boolean;
    isClient: boolean;
    advertiserId?: string | null;
    leadTypes: string[];
  },
) {
  if (!next.isLeads) return { isLeads: false, leadTypes: [] };
  if (next.isClient)
    throw new BadRequestException(
      'A promo is either a client promo or a leads creative',
    );
  const written = distinct(next.leadTypes);
  if (!written.length && !next.advertiserId)
    throw new BadRequestException('A leads creative needs a type or a client');
  const spelled = written.length
    ? await leadTypeNames(prisma, workspaceId)
    : new Map<string, string>();
  return {
    isLeads: true,
    leadTypes: distinct(
      written.map((type) => spelled.get(type.toLocaleLowerCase('ru')) ?? type),
    ),
  };
}

/** Which category, and for a sale: the client's own creatives and the free ones. */
export function leadsWhere(query: {
  isClient?: string;
  isLeads?: string;
  forAdvertiserId?: string;
}): Prisma.PromoWhereInput {
  const category =
    query.isLeads !== undefined
      ? { isLeads: query.isLeads === 'true' }
      : query.isClient !== undefined
        ? { isLeads: false }
        : {};
  if (query.forAdvertiserId === undefined) return category;
  return {
    ...category,
    // `OR` is taken by the search; this one must hold next to it.
    AND: [
      {
        OR: [
          { advertiserId: null },
          { advertiserId: query.forAdvertiserId || null },
        ],
      },
    ],
  };
}
