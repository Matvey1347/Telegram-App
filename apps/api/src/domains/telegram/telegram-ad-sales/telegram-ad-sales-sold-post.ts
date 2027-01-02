import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { moveSoldRemovalToPost } from './telegram-ad-sales-sold-removal';
import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  Prisma,
  TelegramAdPlacementStatus,
  TelegramAdSaleStatus,
} from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { FINISHED_AD_PLACEMENT } from '../telegram-channels/telegram-managed-post-ownership';
import { rethrowPlacementCancelled } from './telegram-ad-placement-cancellation';
import { isWriteConflict } from './telegram-ad-sale-payment-write';
import { withOwnPosts } from './telegram-ad-sales-own-posts';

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

/** An ad the system takes off the channel at a time of its own. */
const REMOVED_IN_TIME = {
  isPermanentSnapshot: false,
  OR: [
    { deleteAfterHoursSnapshot: { not: null } },
    { plannedDeleteAt: { not: null } },
  ],
} satisfies Prisma.TelegramAdSalePlacementWhereInput;

/**
 * An ad that still needs its post. A finished deal gives the post back, unless
 * the ad is still going to remove it from the channel at its own time.
 */
const RUNNING_AD = {
  NOT: FINISHED_AD_PLACEMENT,
  OR: [
    REMOVED_IN_TIME,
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
 * Whoever removes the post of an ad marks the ad first. Until the removal ends
 * the ad keeps its post, even if its deal is cancelled meanwhile: Telegram would
 * delete the message of the next ad.
 */
const beingRemoved = () =>
  ({
    deletedAt: null,
    lastDeletionError: null,
    lastDeletionAttemptAt: { gt: new Date(Date.now() - REMOVAL_HOLD_MS) },
  }) satisfies Prisma.TelegramAdSalePlacementWhereInput;

/** Its cancellation is taking the post off, whatever its deal says. An ad that went out after all keeps no such hold. */
const BEING_CANCELLED = {
  publishedAt: null,
  cancellation: { isNot: null },
} satisfies Prisma.TelegramAdSalePlacementWhereInput;

const holdsItsPost = () =>
  ({
    OR: [RUNNING_AD, beingRemoved(), BEING_CANCELLED],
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

/** Somebody is taking the post off right now, or was stopped doing it. */
export class PostBeingRemovedException extends ConflictException {
  constructor() {
    super(
      'The ad is being removed from the channel right now. Try again in a few minutes.',
    );
  }
}

/** An ad keeps its links while its post is being removed. */
export async function assertNotBeingRemoved(
  db: Pick<Db, 'telegramAdSalePlacement'>,
  placementId: string,
) {
  const removed = await db.telegramAdSalePlacement.findFirst({
    where: { AND: [{ id: placementId }, beingRemoved()] },
    select: { id: true },
  });
  if (removed) throw new PostBeingRemovedException();
}

const owner = { select: { workspaceId: true, telegramChannelId: true } };

/** The ad as it is now, with only the posts of its own channel. */
export async function currentAd(
  db: Pick<Db, 'telegramAdSalePlacement'>,
  workspaceId: string,
  placementId: string,
) {
  const row = await db.telegramAdSalePlacement.findFirst({
    where: { id: placementId, workspaceId },
    select: {
      workspaceId: true,
      telegramChannelId: true,
      managedPostId: true,
      telegramPostId: true,
      managedPost: owner,
      telegramPost: owner,
      publishedAt: true,
      lastDeletionAttemptAt: true,
      lastDeletionError: true,
      updatedAt: true,
    },
  });
  if (!row) throw new NotFoundException('Telegram ad sale placement not found');
  return withOwnPosts(row);
}

/** The mark of one removal: only its owner prolongs it or takes it off. */
export type RemovalHold = Awaited<ReturnType<typeof holdPostForRemoval>>;

/**
 * Keeps the post of an ad from being sold until its removal ends, or refuses:
 * the post may be sold again already, or another removal may be under way. Call
 * it before Telegram is asked. `mine` is the hold to prolong.
 */
export async function holdPostForRemoval(
  prisma: PrismaService,
  buyer: Buyer,
  placement: Required<PostLink> & { id: string },
  mine?: { since: Date },
) {
  return serializableWithRetry(prisma, async (tx) => {
    await assertPostNotSold(tx, buyer, placement);
    const own = await currentAd(tx, buyer.workspaceId, placement.id);
    for (const key of ['managedPostId', 'telegramPostId'] as const) {
      if (own[key] === placement[key]) continue;
      if (placement[key])
        throw new ConflictException(
          'The post of the ad was changed meanwhile. Reload the deal and retry.',
        );
      await assertPostNotSold(tx, buyer, { [key]: own[key] });
    }
    const { lastDeletionAttemptAt, lastDeletionError, updatedAt } = own;
    if (!mine || lastDeletionAttemptAt?.getTime() !== mine.since.getTime())
      await assertNotBeingRemoved(tx, placement.id);
    const since = new Date();
    // The mark is no edit: a publication or an edit under way goes on.
    await tx.telegramAdSalePlacement.updateMany({
      where: { id: placement.id },
      data: {
        lastDeletionAttemptAt: since,
        lastDeletionError: null,
        updatedAt,
      },
    });
    return {
      placementId: placement.id,
      since,
      before: { lastDeletionAttemptAt, lastDeletionError },
      updatedAt,
    };
  });
}

/** The removal is over or did not happen: what was known before comes back. */
export async function releaseHeldPosts(
  prisma: Pick<PrismaService, 'telegramAdSalePlacement'>,
  holds: RemovalHold[],
) {
  for (const { placementId, since, before, updatedAt } of holds) {
    const where = { id: placementId, lastDeletionAttemptAt: since };
    const { count } = await prisma.telegramAdSalePlacement.updateMany({
      where: { ...where, updatedAt },
      data: { ...before, updatedAt },
    });
    if (!count)
      await prisma.telegramAdSalePlacement.updateMany({ where, data: before });
  }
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
  if (buyer.placementId) await assertNotBeingRemoved(tx, buyer.placementId);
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
    const saved = await tx.telegramAdSalePlacement
      .update({
        where: {
          id: buyer.placementId,
          workspaceId: buyer.workspaceId,
          status: { not: TelegramAdPlacementStatus.CANCELLED },
        },
        data: { managedPostId },
      })
      .catch(rethrowPlacementCancelled);
    await moveSoldRemovalToPost(tx, saved);
  });
  notifyScheduledTaskDueWorkChanged('telegram.managed_posts.reconcile_due');
}

/** At worst one of the competing transactions wins per round: this is how many may compete. */
const MAX_ATTEMPTS = 12;

/** Repeats a Serializable transaction that lost to a concurrent one. */
export async function serializableWithRetry<T>(
  prisma: Pick<PrismaService, '$transaction'>,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    const startedAt = Date.now();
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
      // A pause shorter than the transaction itself brings the same rivals back together.
      const spread = Math.min(1_000, attempt * Math.max(20, Date.now() - startedAt));
      await new Promise((resolve) =>
        setTimeout(resolve, spread * Math.random()),
      );
    }
  }
}
