import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';

/** At most two records per link, regardless of how long its placement history is. */
export async function readRotationHistory(
  prisma: PrismaService,
  workspaceId: string,
  ids: string[],
) {
  if (!ids.length)
    return new Map<
      string,
      {
        status: 'PUBLISHED' | 'SCHEDULED';
        scheduledAt: Date;
        publishedAt: Date | null;
        sale: { status: 'CONFIRMED' };
      }[]
    >();
  const rows = await prisma.$queryRaw<
    { id: string; published: Date | null; planned: Date | null }[]
  >(Prisma.sql`
    SELECT p."advertiserLinkId" AS id,
      MAX(COALESCE(p."publishedAt", p."scheduledAt")) FILTER
        (WHERE p.status IN ('PUBLISHED', 'COMPLETED') OR (p.status = 'SCHEDULED' AND p."publishedAt" IS NOT NULL)) AS published,
      MIN(p."scheduledAt") FILTER (WHERE p.status = 'SCHEDULED' AND p."publishedAt" IS NULL) AS planned
    FROM "TelegramAdSalePlacement" p
    JOIN "TelegramAdSale" s ON s.id = p."telegramAdSaleId" AND s."workspaceId" = p."workspaceId"
    WHERE p."workspaceId" = ${workspaceId} AND p."advertiserLinkId" = ANY(${ids}::text[])
      AND p.status IN ('PUBLISHED', 'COMPLETED', 'SCHEDULED') AND s.status <> 'CANCELLED'
    GROUP BY p."advertiserLinkId"
  `);
  return new Map(
    rows.map((row) => [
      row.id,
      [
        ...(row.published
          ? [
              {
                status: 'PUBLISHED' as const,
                scheduledAt: row.published,
                publishedAt: row.published,
                sale: { status: 'CONFIRMED' as const },
              },
            ]
          : []),
        ...(row.planned
          ? [
              {
                status: 'SCHEDULED' as const,
                scheduledAt: row.planned,
                publishedAt: null,
                sale: { status: 'CONFIRMED' as const },
              },
            ]
          : []),
      ],
    ]),
  );
}
