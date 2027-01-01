import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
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
        color: true,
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
        color: item.color ?? null,
        iconPresentation: iconToResolvedEmoji(item.icon),
      },
    ]),
  );
  for (const name of legacy) {
    if (!byKey.has(typeKey(name)))
      byKey.set(typeKey(name), {
        name,
        iconId: null,
        color: null,
        iconPresentation: null,
      });
  }
  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

export async function createLeadType(
  db: CatalogDb,
  workspaceId: string,
  input: { name: string; iconId?: string | null; color?: string | null },
) {
  const name = input.name.trim();
  if (!name || name.length > 40)
    throw new BadRequestException('Type name must contain 1–40 characters');
  const nameKey = typeKey(name);
  const existing = (await listLeadCatalog(db, workspaceId)).find(
    (item) => typeKey(item.name) === nameKey,
  );
  return db.promoLeadType.upsert({
    where: { workspaceId_nameKey: { workspaceId, nameKey } },
    create: {
      workspaceId,
      name: existing?.name ?? name,
      nameKey,
      iconId: existing ? existing.iconId : (input.iconId ?? null),
      ...((existing ? existing.color : input.color) != null
        ? { color: existing ? existing.color : input.color }
        : {}),
    },
    update: { nameKey },
  });
}

/** Editing never renames a type: promos store the name as a string. */
export async function updateLeadType(
  db: CatalogDb,
  workspaceId: string,
  input: { name: string; iconId?: string | null; color?: string | null },
) {
  const nameKey = typeKey(input.name);
  const existing = (await listLeadCatalog(db, workspaceId)).find(
    (item) => typeKey(item.name) === nameKey,
  );
  if (!existing) throw new NotFoundException('Type not found');
  return db.promoLeadType.upsert({
    where: { workspaceId_nameKey: { workspaceId, nameKey } },
    create: {
      workspaceId,
      name: existing.name,
      nameKey,
      iconId: input.iconId === undefined ? existing.iconId : input.iconId,
      color: input.color === undefined ? existing.color : input.color,
    },
    update: {
      ...(input.iconId !== undefined ? { iconId: input.iconId } : {}),
      ...(input.color !== undefined ? { color: input.color } : {}),
    },
  });
}
