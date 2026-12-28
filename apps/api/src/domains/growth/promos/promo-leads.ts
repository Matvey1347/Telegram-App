import { BadRequestException } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';

type Promos = Pick<
  PrismaClient | Prisma.TransactionClient,
  'promo' | 'promoLeadType'
>;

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
  const [stored, legacy] = await Promise.all([
    prisma.promoLeadType.findMany({
      where: { workspaceId },
      select: { name: true },
    }),
    listLegacyLeadTypes(prisma, workspaceId),
  ]);
  return distinct([...stored.map((item) => item.name), ...legacy]).sort(
    (a, b) => a.localeCompare(b, 'ru'),
  );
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
  const known = written.length ? await listLeadTypes(prisma, workspaceId) : [];
  const spelled = new Map(
    known.map((type) => [type.toLocaleLowerCase('ru'), type]),
  );
  return {
    isLeads: true,
    leadTypes: written.map(
      (type) => spelled.get(type.toLocaleLowerCase('ru')) ?? type,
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
