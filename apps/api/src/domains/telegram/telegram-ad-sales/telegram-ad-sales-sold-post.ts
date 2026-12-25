import { ConflictException } from '@nestjs/common';
import { Prisma, TelegramAdSaleStatus } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { FINISHED_AD_PLACEMENT } from '../telegram-channels/telegram-managed-post-ownership';
import { isWriteConflict } from './telegram-ad-sale-payment-write';

type Db = Pick<
  PrismaService,
  'telegramAdSalePlacement' | 'telegramManagedPost' | 'telegramPost'
>;
type PostLink = {
  managedPostId?: string | null;
  telegramPostId?: string | null;
};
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
const RUNNING_AD = {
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

/** Longer than any removal takes; a stopped process must not hold a post. */
const REMOVAL_HOLD_MS = 10 * 60_000;

/**
 * An ad that is over but is being removed right now keeps its post as well:
 * Telegram would delete the message of the new ad.
 */
const holdsItsPost = () =>
  ({
    OR: [
      RUNNING_AD,
      {
        deletedAt: null,
        lastDeletionError: null,
        lastDeletionAttemptAt: { gt: new Date(Date.now() - REMOVAL_HOLD_MS) },
      },
    ],
  }) satisfies Prisma.TelegramAdSalePlacementWhereInput;

/** Posts and messages no ad needs: only these go with a deleted deal. */
export const notOnSale = () => ({ adSalePlacements: { none: holdsItsPost() } });

/** Another ad has the post. */
export class PostAlreadySoldException extends ConflictException {}

/**
 * The channel and every message of what a link points at. An album is one post
 * of several messages, and a link may name any of them.
 */
async function linkedPost(db: Db, workspaceId: string, link: PostLink) {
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
  const albums = message
    ? await db.telegramManagedPost.findMany({
        where: {
          workspaceId,
          telegramChannelId,
          telegramMessageIds: { has: message.telegramMessageId },
        },
        select: { telegramMessageIds: true },
      })
    : [];
  const messageIds = new Set([
    ...(post?.telegramMessageIds ?? []),
    ...(message ? [message.telegramMessageId] : []),
    ...albums.flatMap((album) => album.telegramMessageIds),
  ]);
  return { telegramChannelId, messageIds: [...messageIds] };
}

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
  const linked = await linkedPost(db, workspaceId, link);
  if (!linked) return null;
  const { telegramChannelId, messageIds } = linked;
  const scope = { workspaceId, telegramChannelId };
  return {
    ...scope,
    OR: [
      ...(managedPostId ? [{ managedPostId }] : []),
      ...(telegramPostId ? [{ telegramPostId }] : []),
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
    where: { AND: [others, holdsItsPost()] },
    select: { sale: { select: { title: true, advertiserName: true } } },
  });
  return { others, holder };
}

/** Refuses a post that another running ad holds. */
export async function assertPostNotSold(db: Db, buyer: Buyer, link: PostLink) {
  const found = await otherAds(db, buyer, link);
  if (found?.holder) {
    const { title, advertiserName } = found.holder.sale;
    throw new PostAlreadySoldException(
      `The post is already sold in the ad deal «${title?.trim() || advertiserName}». Detach it there or wait until that ad is over. To prolong the ad, change its time in that deal.`,
    );
  }
  return found?.others;
}

/**
 * Keeps the post of an ad from being sold until its removal ends, or refuses:
 * the post may be sold again already. Call it before Telegram is asked.
 */
export async function holdPostForRemoval(
  prisma: PrismaService,
  buyer: Buyer,
  placement: PostLink & { id: string },
) {
  await serializableWithRetry(prisma, async (tx) => {
    await assertPostNotSold(tx, buyer, placement);
    await tx.telegramAdSalePlacement.updateMany({
      where: { id: placement.id, NOT: RUNNING_AD },
      data: { lastDeletionAttemptAt: new Date(), lastDeletionError: null },
    });
  });
}

/** The removal did not happen: the post can be sold again. */
export async function releaseHeldPosts(
  prisma: Pick<PrismaService, 'telegramAdSalePlacement'>,
  placementIds: string[],
) {
  await prisma.telegramAdSalePlacement.updateMany({
    where: {
      id: { in: placementIds },
      deletedAt: null,
      lastDeletionError: null,
      NOT: RUNNING_AD,
    },
    data: { lastDeletionAttemptAt: null },
  });
}

/**
 * Takes the post for one ad. Only inside a Serializable transaction that also
 * writes the link: of two such transactions PostgreSQL lets one through.
 * Ads that are over let our post go, or deleting their deal would delete it.
 * One that was never published lets the message go too, or the message would
 * make it published.
 */
export async function claimPostForAd(
  tx: Prisma.TransactionClient,
  buyer: Buyer,
  link: PostLink,
) {
  const over = await assertPostNotSold(tx, buyer, link);
  if (!over) return;
  await tx.telegramAdSalePlacement.updateMany({
    where: { AND: [over, { managedPostId: { not: null } }] },
    data: { managedPostId: null },
  });
  await tx.telegramAdSalePlacement.updateMany({
    where: {
      AND: [over, { telegramPostId: { not: null }, publishedAt: null }],
    },
    data: { telegramPostId: null },
  });
}

/** The same for all posts of new deals, in one order for everybody. */
export async function claimPostsForAds(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  links: PostLink[],
) {
  const keyOf = (link: PostLink) => link.telegramPostId ?? link.managedPostId;
  const sold = links
    .filter(keyOf)
    .sort((a, b) => (keyOf(a)! < keyOf(b)! ? -1 : 1));
  const taken = new Set<string>();
  for (const link of sold) {
    const linked = await linkedPost(tx, workspaceId, link);
    const messages = (linked?.messageIds ?? []).map(
      (id) => `${linked?.telegramChannelId}:${id}`,
    );
    const names = new Set([keyOf(link)!, ...messages]);
    if ([...names].some((name) => taken.has(name)))
      throw new PostAlreadySoldException(
        'One post is chosen for several ads. Sell it once.',
      );
    names.forEach((name) => taken.add(name));
    await claimPostForAd(tx, { workspaceId }, link);
  }
}

/** Gives the post to an ad before the deal goes on: a refusal changes nothing. */
export async function linkPostToAd(
  prisma: PrismaService,
  buyer: { workspaceId: string; placementId: string },
  managedPostId: string,
) {
  await serializableWithRetry(prisma, async (tx) => {
    await claimPostForAd(tx, buyer, { managedPostId });
    await tx.telegramAdSalePlacement.update({
      where: { id: buyer.placementId, workspaceId: buyer.workspaceId },
      data: { managedPostId },
    });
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
