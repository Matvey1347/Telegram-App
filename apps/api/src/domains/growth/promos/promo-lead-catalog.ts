import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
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
        color: true,
        aliases: true,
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
  const aliases = new Map(
    stored.flatMap((item) =>
      (item.aliases ?? []).map((alias) => [alias, item.name] as const),
    ),
  );
  for (const name of legacy) {
    const canonical = aliases.get(typeKey(name)) ?? name;
    if (!byKey.has(typeKey(canonical)))
      byKey.set(typeKey(canonical), {
        name: canonical,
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
  let nameKey = typeKey(name);
  const stored = await db.promoLeadType.findMany({
    where: { workspaceId },
    select: { name: true, aliases: true },
  });
  const alias = stored.find((item) => item.aliases?.includes(nameKey));
  if (alias) nameKey = typeKey(alias.name);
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

/** Rename the catalog entry and every stored assignment together. */
export async function renameLeadType(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  input: {
    name: string;
    newName: string;
    iconId?: string | null;
    color?: string | null;
  },
) {
  const name = input.newName.trim();
  if (!name || name.length > 40)
    throw new BadRequestException('Type name must contain 1–40 characters');
  const catalog = await listLeadCatalog(tx, workspaceId);
  const original = catalog.find(
    (item) => typeKey(item.name) === typeKey(input.name),
  );
  if (!original) throw new NotFoundException('Type not found');
  if (name === original.name) return updateLeadType(tx, workspaceId, input);
  if (
    catalog.some(
      (item) =>
        typeKey(item.name) === typeKey(name) &&
        typeKey(item.name) !== typeKey(original.name),
    )
  )
    throw new ConflictException('Type name already exists');
  const stored = await updateLeadType(tx, workspaceId, input);
  const targetKey = typeKey(name);
  const reserved = await tx.promoLeadType.findMany({
    where: { workspaceId },
    select: { id: true, aliases: true },
  });
  if (
    reserved.some(
      (item) => item.id !== stored.id && item.aliases.includes(targetKey),
    )
  )
    throw new ConflictException('Type name already exists');
  const oldKey = typeKey(original.name);
  const aliases = [
    ...new Set([
      ...(stored.aliases ?? []).filter((alias) => alias !== targetKey),
      ...(oldKey === targetKey ? [] : [oldKey]),
    ]),
  ];
  const renamed = await tx.promoLeadType.update({
    where: { id: stored.id },
    data: { name, nameKey: targetKey, aliases },
  });
  await tx.$executeRaw`
      UPDATE "Promo" AS p
      SET "leadTypes" = ARRAY(
        SELECT CASE WHEN lower(btrim(value)) = ${oldKey} THEN ${name} ELSE value END
        FROM unnest(p."leadTypes") WITH ORDINALITY AS item(value, position)
        ORDER BY position
      ), "updatedAt" = CURRENT_TIMESTAMP
      WHERE p."workspaceId" = ${workspaceId}
        AND EXISTS (SELECT 1 FROM unnest(p."leadTypes") AS item(value) WHERE lower(btrim(value)) = ${oldKey})
    `;
  return renamed;
}
