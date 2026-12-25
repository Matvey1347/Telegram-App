import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { UNRESOLVED_POST_LINKS_MESSAGE } from './telegram-posts.errors';

/** A post accepted for this long ago may still be waiting for its turn. */
const OVERDUE_MS = 30 * 60_000;

export type AccountPublicationDb = Pick<
  PrismaService,
  | 'telegramManagedPost'
  | 'telegramPostBatchDelivery'
  | 'telegramAdSalePlacement'
  | 'mutualPromotionWorkItem'
>;

/** Enough to tell a retry that has never reached Telegram from the others. */
const retrySelect = {
  id: true,
  scheduleMode: true,
  deliveryNextAttemptAt: true,
  deliveryClaimOwner: true,
  lastError: true,
  telegramMessageIds: true,
  telegramScheduledMessageIds: true,
  scheduleTargetAt: true,
  sendOperations: { select: { id: true }, take: 1 },
} satisfies Prisma.TelegramManagedPostSelect;
type Retry = Prisma.TelegramManagedPostGetPayload<{
  select: typeof retrySelect;
}>;

/**
 * The post links to one that is not published yet. The publisher finds this out
 * from the database and stops before its first request through an account, so the
 * account is busy with such a post only if the link is fixed by its next attempt.
 */
const stopsBeforeTelegram = (post: Retry) =>
  post.scheduleMode === 'LOCAL' &&
  post.deliveryClaimOwner === null &&
  post.scheduleTargetAt === null &&
  !post.sendOperations.length &&
  !post.telegramMessageIds.length &&
  !post.telegramScheduledMessageIds.length &&
  Boolean(post.lastError?.startsWith(`${UNRESOLVED_POST_LINKS_MESSAGE}:`));

export type PublicationWork = {
  /** What is due, for the log; null when nothing keeps the account busy. */
  due: string | null;
  /** The nearest attempt of a post that so far stops before using an account. */
  attempt: { postId: string; at: Date } | null;
};

/**
 * Whether anything is sent, retried, moved or removed before `until` in a
 * channel these integrations of one Telegram account can reach. The conditions
 * mirror the ones the publication and removal tasks run on. Every kind of post
 * counts: they all leave through the same connection.
 */
export async function findPublicationWork(
  db: AccountPublicationDb,
  account: { integrationIds: string[]; workspaceIds: string[] },
  now: Date,
  until: Date,
): Promise<PublicationWork> {
  const telegramChannel: Prisma.TelegramChannelWhereInput = {
    OR: [
      {
        sourceAccesses: {
          some: {
            sourceType: 'MTPROTO',
            sourceId: { in: account.integrationIds },
          },
        },
      },
      {
        adminLinks: {
          some: {
            telegramUserAccountIntegrationId: { in: account.integrationIds },
          },
        },
      },
    ],
  };
  const soon = { lte: until };
  const [post, retries, delivery, placement, item] = await Promise.all([
    db.telegramManagedPost.findFirst({
      where: {
        telegramChannel,
        OR: [
          {
            scheduledAt: {
              gte: new Date(now.getTime() - OVERDUE_MS),
              lte: until,
            },
            OR: [
              { status: { in: ['SCHEDULED', 'FAILED'] } },
              // A folder promotion publishes its prepared drafts.
              { status: 'DRAFT', mutualPromotionDelivery: { isNot: null } },
            ],
          },
          // Telegram sends a native schedule itself. An overdue LOCAL post is ours to send.
          { status: 'SCHEDULED', scheduleMode: 'LOCAL', scheduledAt: soon },
          { status: 'PUBLISHING' },
          {
            status: { in: ['SCHEDULED', 'FAILED'] },
            scheduleTargetAt: { not: null },
            OR: [{ scheduleTargetAt: soon }, { scheduleCheckAt: soon }],
          },
          {
            status: 'PUBLISHED',
            deleteAt: soon,
            telegramRemoteStatus: { not: 'AUTO_DELETED' },
          },
        ],
      },
      select: { id: true },
    }),
    db.telegramManagedPost.findMany({
      where: {
        telegramChannel,
        status: 'FAILED',
        deliveryAttemptCount: { gt: 0 },
        deliveryNextAttemptAt: soon,
      },
      orderBy: { deliveryNextAttemptAt: 'asc' },
      select: retrySelect,
    }),
    db.telegramPostBatchDelivery.findFirst({
      where: {
        telegramChannel,
        OR: [
          { status: 'SCHEDULED', scheduledAt: soon },
          { status: { in: ['PUBLISHING', 'DELETING'] } },
          {
            status: { in: ['SCHEDULED', 'FAILED', 'DELETE_FAILED'] },
            nextAttemptAt: soon,
          },
          { status: 'PUBLISHED', deleteAt: soon },
        ],
      },
      select: { id: true },
    }),
    db.telegramAdSalePlacement.findFirst({
      where: {
        telegramChannel,
        status: 'PUBLISHED',
        plannedDeleteAt: soon,
        deletedAt: null,
        isPermanentSnapshot: false,
      },
      select: { id: true },
    }),
    // A folder is not tied to one channel, so its whole workspace counts.
    db.mutualPromotionWorkItem.findFirst({
      where: {
        workspaceId: { in: account.workspaceIds },
        kind: { in: ['PUBLISH_POST', 'FINISH_FOLDER'] },
        status: { in: ['PENDING', 'PROCESSING', 'RETRY'] },
        nextAttemptAt: soon,
      },
      select: { id: true },
    }),
  ]);
  const retry = retries.find((candidate) => !stopsBeforeTelegram(candidate));
  const due =
    (post && `post ${post.id}`) ??
    (retry && `retry of post ${retry.id}`) ??
    (delivery && `bulk post delivery ${delivery.id}`) ??
    (placement && `advertising placement ${placement.id}`) ??
    (item && `folder promotion step ${item.id}`) ??
    null;
  const [next] = retries;
  return {
    due,
    attempt: next?.deliveryNextAttemptAt
      ? { postId: next.id, at: next.deliveryNextAttemptAt }
      : null,
  };
}
