import { BadRequestException } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { listLegacyLeadTypes } from './promo-leads';
import { iconToResolvedEmoji } from '../../../common/icons/resolved-emoji';

type CatalogDb = Pick<PrismaClient, 'promo' | 'promoLeadType'>;
const typeKey = (name: string) => name.trim().toLocaleLowerCase('ru');

/** Includes existing free-form types, without forcing a data migration. */
export async function listLeadCatalog(db: CatalogDb, workspaceId: string) {
  const [stored, legacy] = await Promise.all([
    db.promoLeadType.findMany({
      where: { workspaceId },
      select: {
        name: true,
        iconId: true,
        icon: {
          select: {
            id: true,
            type: true,
            name: true,
            emoji: true,
            imageUrl: true,
          },
        },
      },
    }),
    listLegacyLeadTypes(db, workspaceId),
  ]);
  const byKey = new Map(
    stored.map((item) => [
      typeKey(item.name),
      {
        name: item.name,
        iconId: item.iconId,
        iconPresentation: iconToResolvedEmoji(item.icon),
      },
    ]),
  );
  for (const name of legacy) {
    if (!byKey.has(typeKey(name)))
      byKey.set(typeKey(name), { name, iconId: null, iconPresentation: null });
  }
  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

export async function createLeadType(
  db: CatalogDb,
  workspaceId: string,
  input: { name: string; iconId?: string | null },
) {
  const name = input.name.trim();
  if (!name || name.length > 40)
    throw new BadRequestException('Type name must contain 1–40 characters');
  const nameKey = typeKey(name);
  if (
    (await listLeadCatalog(db, workspaceId)).some(
      (item) => typeKey(item.name) === nameKey,
    )
  )
    throw new BadRequestException('Type already exists');
  try {
    return await db.promoLeadType.create({
      data: { workspaceId, name, nameKey, iconId: input.iconId ?? null },
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    )
      throw new BadRequestException('Type already exists');
    throw error;
  }
}
