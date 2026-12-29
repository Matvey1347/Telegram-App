import { BadRequestException } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { assertClientLinks } from './telegram-advertiser-link-rules';

type Db = Pick<
  PrismaClient | Prisma.TransactionClient,
  'telegramAdvertiserLink' | 'telegramAdvertiser' | 'promo'
>;

/** What each placement says it advertises must be the buying client's to use. */
export async function assertPlacementChoices(
  db: Db,
  workspaceId: string,
  advertiserId: string | null,
  placements: Array<{
    advertiserLinkId?: string | null;
    promoId?: string | null;
  }>,
  ownerScope?: () => Promise<string | undefined>,
) {
  await assertClientLinks(
    db,
    workspaceId,
    advertiserId,
    placements,
    ownerScope,
  );
  const ids = [
    ...new Set(placements.flatMap((placement) => placement.promoId || [])),
  ];
  if (!ids.length) return;
  // A leads creative that nobody owns, or that is pinned to this very client.
  const found = await db.promo.count({
    where: {
      id: { in: ids },
      workspaceId,
      isLeads: true,
      archivedAt: null,
      OR: [{ advertiserId: null }, ...(advertiserId ? [{ advertiserId }] : [])],
    },
  });
  if (found !== ids.length)
    throw new BadRequestException(
      'This creative cannot be used for this client',
    );
}
