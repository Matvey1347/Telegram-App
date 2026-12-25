import { ConflictException } from '@nestjs/common';
import { Prisma, TelegramAdSaleStatus } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { FINISHED_AD_PLACEMENT } from '../telegram-channels/telegram-managed-post-ownership';
import { isWriteConflict } from './telegram-ad-sale-payment-write';

type Db = Pick<
  PrismaService,
  'telegramAdSalePlacement' | 'telegramManagedPost' | 'telegramPost'
>;
type PostLink = { managedPostId?: string | null; telegramPostId?: string | null };
type Buyer = {
  workspaceId: string;
  /** The placement that gets the post: its own link is no obstacle. */
  placementId?: string;
  /** A deal that may hold the post already, such as one a retry continues. */
  saleId?: string;
};

/**
 * An ad that still needs its post. A finished deal gives the post back, unless
 * the ad is still going to remove it from the channel at its own time.
 */
const HOLDS_ITS_POST = {
  NOT: FINISHED_AD_PLACEMENT,
  OR: [
    { isPermanentSnapshot: false },
    {
      sale: {
        status: {
          notIn: [
            TelegramAdSaleStatus.COMPLETED,
            TelegramAdSaleStatus.CANCELLED,
          ],
        },
      },
    },
  ],
} satisfies Prisma.TelegramAdSalePlacementWhereInput;

/** Posts and messages no running ad needs: only these go with a deleted deal. */
export const NOT_ON_SALE = { adSalePlacements: { none: HOLDS_ITS_POST } };

/**
 * Placements with the same message in the channel. One ad may be linked to our
 * post and another to the message itself, so the numbers are compared as well.
 */
async function samePost(
  db: Db,
  workspaceId: string,
  link: PostLink,
): Promise<Prisma.TelegramAdSalePlacementWhereInput | null> {
  const { managedPostId, telegramPostId } = link;
  const [post, message] = await Promise.all([
    managedPostId
      ? db.telegramManagedPost.findFirst({
          where: { id: managedPostId, workspaceId },
          select: { telegramChannelId: true, telegramMessageIds: true },
        })
      : null,
    telegramPostId
      ? db.telegramPost.findFirst({
          where: { id: telegramPostId, workspaceId },
          select: { telegramChannelId: true, telegramMessageId: true },
        })
      : null,
  ]);
  const telegramChannelId =
    post?.telegramChannelId ?? message?.telegramChannelId;
  if (!telegramChannelId) return null;
  const scope = { workspaceId, telegramChannelId };
  const messageIds = [
    ...(post?.telegramMessageIds ?? []),
    ...(message ? [message.telegramMessageId] : []),
  ];
  return {
    ...scope,
    OR: [
      ...(post ? [{ managedPostId }] : []),
      ...(message ? [{ telegramPostId }] : []),
      {
        managedPost: { ...scope, telegramMessageIds: { hasSome: messageIds } },
      },
      { telegramPost: { ...scope, telegramMessageId: { in: messageIds } } },
    ],
  };
}

/** Every other ad with the same post, and the running one that holds it. */
async function otherAds(db: Db, buyer: Buyer, link: PostLink) {
  const same = await samePost(db, buyer.workspaceId, link);
  if (!same) return null;
  const others = {
    AND: [
      same,
      ...(buyer.placementId ? [{ id: { not: buyer.placementId } }] : []),
      ...(buyer.saleId ? [{ telegramAdSaleId: { not: buyer.saleId } }] : []),
    ],
  };
  const holder = await db.telegramAdSalePlacement.findFirst({
    where: { AND: [others, HOLDS_ITS_POST] },
    select: { sale: { select: { title: true, advertiserName: true } } },
  });
  return { others, holder };
}

/** Refuses a post that another running ad holds. */
export async function assertPostNotSold(db: Db, buyer: Buyer, link: PostLink) {
  const found = await otherAds(db, buyer, link);
  if (found?.holder) {
    const { title, advertiserName } = found.holder.sale;
    throw new ConflictException(
      `The post is already sold in the ad deal «${title?.trim() || advertiserName}». Detach it there or wait until that ad is over. To prolong the ad, change its time in that deal.`,
    );
  }
  return found?.others;
}

/** The ads of a deal whose post a running ad of another deal has taken over. */
export async function placementsWithResoldPost(
  db: Db,
  saleId: string,
  placements: Array<PostLink & { id: string; workspaceId: string }>,
) {
  const resold = new Set<string>();
  for (const placement of placements) {
    const buyer = { workspaceId: placement.workspaceId, saleId };
    if ((await otherAds(db, buyer, placement))?.holder)
      resold.add(placement.id);
  }
  return resold;
}

/**
 * Takes the post for one ad. Only inside a Serializable transaction that also
 * writes the link: of two such transactions PostgreSQL lets one through.
 * Ads that are over let our post go, or deleting their deal would delete it.
 */
export async function claimPostForAd(
  tx: Prisma.TransactionClient,
  buyer: Buyer,
  link: PostLink,
) {
  const over = await assertPostNotSold(tx, buyer, link);
  if (over)
    await tx.telegramAdSalePlacement.updateMany({
      where: { AND: [over, { managedPostId: { not: null } }] },
      data: { managedPostId: null },
    });
}

const MAX_ATTEMPTS = 6;

/** Repeats a Serializable transaction that lost to a concurrent one. */
export async function serializableWithRetry<T>(
  prisma: Pick<PrismaService, '$transaction'>,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await prisma.$transaction(work, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      });
    } catch (error) {
      if (!isWriteConflict(error)) throw error;
      if (attempt === MAX_ATTEMPTS)
        throw new ConflictException(
          'The deal is being changed by somebody else. Reload it and retry.',
        );
      await new Promise((resolve) =>
        setTimeout(resolve, attempt * 20 * Math.random()),
      );
    }
  }
}
