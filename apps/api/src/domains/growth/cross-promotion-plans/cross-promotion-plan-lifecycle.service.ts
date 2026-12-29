import { forwardRef, Inject, Injectable } from '@nestjs/common';
import type {
  CrossPromotionPlacementPost,
  CrossPromotionTargetInput,
} from '@telegram-system/shared';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { PrismaService } from '../../../prisma/prisma.service';
import { MANAGED_POST_IDENTITY_RETRY_MS } from '../../operations/scheduled-tasks/due-work-predicates';
import { TelegramManagedPostRemoteDeletionService } from '../../telegram/telegram-channels/telegram-managed-post-remote-deletion.service';
import { CrossPromotionPlanBotNotificationService } from './cross-promotion-plan-bot-notification.service';
import { placementSlot } from './cross-promotion-placement-binding';
import { isPartnerOnlyPlan } from './cross-promotion-debt-only';
import {
  configuredPlacements,
  dueByPlan,
  isRemovalDue,
  LIFECYCLE_STATUSES,
  type StoredPlacement,
} from './cross-promotion-removal-term';

/** Reads of one plan in a pass while other writers keep changing it. */
const MAX_PLAN_READS = 3;
const json = <T>(value: unknown, fallback: T): T =>
  value && typeof value === 'object' ? (value as T) : fallback;

@Injectable()
export class CrossPromotionPlanLifecycleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly remoteDeletion: TelegramManagedPostRemoteDeletionService,
    @Inject(forwardRef(() => CrossPromotionPlanBotNotificationService))
    private readonly notifications: CrossPromotionPlanBotNotificationService,
  ) {}

  async nextDueAt() {
    return (
      (
        await this.prisma.crossPromotionPlan.findFirst({
          where: {
            status: { in: LIFECYCLE_STATUSES },
            nextDueAt: { not: null },
          },
          orderBy: [{ nextDueAt: 'asc' }, { id: 'asc' }],
          select: { nextDueAt: true },
        })
      )?.nextDueAt ?? null
    );
  }

  async processDueActions(now = new Date(), limit = 20) {
    const plans = await this.prisma.crossPromotionPlan.findMany({
      where: {
        status: { in: LIFECYCLE_STATUSES },
        nextDueAt: { lte: now },
      },
      orderBy: [{ nextDueAt: 'asc' }, { id: 'asc' }],
      take: Math.max(1, Math.min(limit, 100)),
    });
    let completed = 0;
    let retried = 0;
    const queue = plans.map((plan) => ({ plan, attempt: 1 }));
    for (const { plan, attempt } of queue) {
      // A move, an edit or a reschedule may run meanwhile. Its deadline and its
      // claim win: every write below is only for the plan as it was read. The
      // changed plan is looked at again in this pass, due or not: an edit sets
      // the next wake without knowing what this pass still had to do.
      const lookAgain = async () => {
        if (attempt >= MAX_PLAN_READS) return;
        const changed = await this.prisma.crossPromotionPlan.findFirst({
          where: { id: plan.id, status: { in: LIFECYCLE_STATUSES } },
        });
        if (changed) queue.push({ plan: changed, attempt: attempt + 1 });
      };
      const unchanged = {
        id: plan.id,
        revision: plan.revision,
        status: { in: LIFECYCLE_STATUSES },
      };
      const post = json<CrossPromotionPlacementPost>(plan.publicationPost, {
        title: '',
        text: '',
        imageUrls: [],
        buttonRows: [],
      });
      const stored = json<StoredPlacement[]>(plan.placementPostIds, []);
      const configured = configuredPlacements(post);
      const managedPosts = stored.length
        ? await this.prisma.telegramManagedPost.findMany({
            where: {
              workspaceId: plan.workspaceId,
              id: { in: stored.map((placement) => placement.managedPostId) },
            },
            select: {
              id: true,
              status: true,
              telegramRemoteStatus: true,
              telegramChannelId: true,
              publishedAt: true,
              scheduledAt: true,
              deliveryNextAttemptAt: true,
              telegramMessageUrls: true,
              telegramIdLastCheckedAt: true,
            },
          })
        : [];
      const hasPublishedPost = managedPosts.some(
        (managedPost) =>
          managedPost.status === 'PUBLISHED' &&
          managedPost.telegramRemoteStatus !== 'AUTO_DELETED',
      );
      const allPublished =
        Boolean(stored.length) &&
        managedPosts.length === stored.length &&
        managedPosts.every((managedPost) => managedPost.status === 'PUBLISHED');
      if (allPublished && !plan.botPublicationConfirmedAt) {
        const [claim] =
          await this.prisma.crossPromotionPlan.updateManyAndReturn({
            where: { ...unchanged, botPublicationConfirmedAt: null },
            data: { botPublicationConfirmedAt: now },
            select: { revision: true },
          });
        if (!claim) {
          await lookAgain();
          continue;
        }
        unchanged.revision = claim.revision;
        const usedConfiguredPlacements = new Set<number>();
        const publishedPosts = managedPosts.map((managedPost) => {
          const storedPlacement = stored.find(
            (placement) => placement.managedPostId === managedPost.id,
          );
          const configuredIndex = configured.findIndex(
            (placement, index) =>
              !usedConfiguredPlacements.has(index) &&
              placement.telegramChannelId === managedPost.telegramChannelId &&
              (storedPlacement?.publicationId == null ||
                placement.publicationId === storedPlacement.publicationId),
          );
          if (configuredIndex >= 0)
            usedConfiguredPlacements.add(configuredIndex);
          const configuredPlacement =
            configuredIndex >= 0 ? configured[configuredIndex] : undefined;
          return {
            telegramChannelId: managedPost.telegramChannelId,
            telegramMessageUrls: managedPost.telegramMessageUrls,
            publicationId:
              storedPlacement?.publicationId ??
              configuredPlacement?.publicationId,
            scheduledAt: configuredPlacement?.scheduledAt,
            publishedAt: managedPost.publishedAt,
            deleteAt: configuredPlacement?.deleteAt,
          };
        });
        await this.notifications.sendPublicationConfirmation({
          workspaceId: plan.workspaceId,
          userId: plan.createdByUserId,
          title: plan.title,
          publicationPost: plan.publicationPost,
          posts: publishedPosts,
        });
      }
      const partnerPlacements = post.partnerPublications?.length
        ? post.partnerPublications.flatMap(
            (publication) => publication.placements,
          )
        : (post.partnerPlacements ?? []);
      // Partner channels are external: their actual Telegram message cannot be
      // queried from our account. Once their planned time has arrived, the
      // placement is underway and the promotion must no longer be Scheduled.
      const hasPartnerPublicationStarted = partnerPlacements.some(
        (placement) => {
          const scheduledAt = Date.parse(placement.scheduledAt);
          return Number.isFinite(scheduledAt) && scheduledAt <= now.getTime();
        },
      );
      const partnerOnlyStarted =
        !partnerPlacements.length &&
        plan.scheduledAt <= now &&
        isPartnerOnlyPlan({
          kind: plan.kind,
          targets: json<CrossPromotionTargetInput[]>(plan.targets, []),
          publicationPost: post,
        }) &&
        Boolean(
          await this.prisma.crossPromotionPendingPlacement.findFirst({
            where: {
              workspaceId: plan.workspaceId,
              planId: plan.id,
              side: 'MINE',
            },
            select: { id: true },
          }),
        );
      const isActive =
        hasPublishedPost || hasPartnerPublicationStarted || partnerOnlyStarted;
      // A post with no record cannot be deleted by us or retried: the plan
      // names it for a manual check and finishes without it.
      const missingNote = await this.missingPostsNote(
        plan.workspaceId,
        stored.filter(
          (placement) =>
            !managedPosts.some((item) => item.id === placement.managedPostId),
        ),
      );
      let hasDueMissingPost = false;
      // Wake for a due post that has not gone out yet but still will: at
      // its own time, then every minute until it is out and deleted.
      const awaiting: number[] = [];
      const dueIds = stored
        .filter((placement) => {
          // Bound by name, never guessed; unbound posts are kept.
          const config = placementSlot(configured, placement, stored);
          if (!config) return false;
          // A post without auto-delete is still awaited until it is out.
          const isDue = isRemovalDue(config, placement, now);
          if (config.deleteAt && !isDue) return false;
          const managedPost = managedPosts.find(
            (item) => item.id === placement.managedPostId,
          );
          // Never handed to deletion before it is out: a deadline must not
          // cancel a post before its release.
          if (!managedPost) {
            // With no record left at all there is nothing to wake for.
            hasDueMissingPost ||=
              isDue ||
              (!managedPosts.length &&
                Date.parse(config.scheduledAt) <= now.getTime());
            return false;
          }
          if (managedPost.status === 'PUBLISHED') return isDue;
          if (
            ['SCHEDULED', 'PUBLISHING'].includes(managedPost.status) ||
            (managedPost.status === 'FAILED' &&
              managedPost.deliveryNextAttemptAt)
          )
            awaiting.push(
              Math.max(
                now.getTime() + 60_000,
                managedPost.scheduledAt?.getTime() ?? 0,
              ),
            );
          return false;
        })
        .map((placement) => placement.managedPostId);
      const awaitingAt = awaiting.length
        ? new Date(Math.min(...awaiting))
        : null;
      const pendingPublicationConfirmationAt =
        !allPublished && !plan.botPublicationConfirmedAt
          ? nextPublicationConfirmationAt(managedPosts, now)
          : null;
      if (!dueIds.length && (!hasDueMissingPost || awaitingAt)) {
        const futurePublication = [...configured, ...partnerPlacements]
          .map((placement) => Date.parse(placement.scheduledAt))
          .filter(
            (timestamp) =>
              Number.isFinite(timestamp) && timestamp > now.getTime(),
          );
        const futureDeletion = configured
          .flatMap((placement) =>
            placement.deleteAt ? [Date.parse(placement.deleteAt)] : [],
          )
          .filter(
            (timestamp) =>
              Number.isFinite(timestamp) && timestamp > now.getTime(),
          );
        const lifecycleDueAt = isActive
          ? futureDeletion.length
            ? new Date(Math.min(...futureDeletion))
            : null
          : new Date(
              Math.min(
                ...futurePublication,
                // The post may come out before the next look at the plan.
                ...futureDeletion,
                now.getTime() + 60_000,
              ),
            );
        const { count } = await this.prisma.crossPromotionPlan.updateMany({
          where: unchanged,
          data: {
            status: isActive ? 'ACTIVE' : 'SCHEDULED',
            // Keep an unconfirmed native publication on the due-driven path
            // until Telegram identity reconciliation has observed it. Without
            // this, the next lifecycle wake can be its deletion hours later.
            nextDueAt: earliestDate(
              lifecycleDueAt,
              pendingPublicationConfirmationAt,
              awaitingAt,
            ),
            lastError: missingNote,
          },
        });
        if (!count) await lookAgain();
        continue;
      }
      const deletion = dueIds.length
        ? await this.remoteDeletion.deletePublishedManagedPosts({
            workspaceId: plan.workspaceId,
            managedPostIds: dueIds,
            // The pass goes on while people edit plans: a post whose term was
            // moved stays, and the changed plan is looked at again below.
            stillDue: dueByPlan(this.prisma, plan.id, now),
          })
        : null;
      if (deletion?.failed) {
        const { count } = await this.prisma.crossPromotionPlan.updateMany({
          where: unchanged,
          data: {
            status: 'ACTIVE',
            nextDueAt: new Date(now.getTime() + 60_000),
            lastError:
              deletion.results.find((item) => !item.success)?.error ??
              'Telegram deletion failed',
          },
        });
        if (count) retried += 1;
        else await lookAgain();
        continue;
      }
      const future = configured
        .flatMap((placement) =>
          placement.deleteAt ? [Date.parse(placement.deleteAt)] : [],
        )
        .filter(
          (timestamp) =>
            Number.isFinite(timestamp) && timestamp > now.getTime(),
        );
      // Not completed while a post still waits to go out.
      if (awaitingAt) future.push(awaitingAt.getTime());
      // The first day's deletion often falls on the second day's slot: come back
      // for the confirmation, not only for the next deletion. Never a reason by
      // itself to keep the plan open.
      if (future.length && pendingPublicationConfirmationAt)
        future.push(pendingPublicationConfirmationAt.getTime());
      const { count } = await this.prisma.crossPromotionPlan.updateMany({
        where: unchanged,
        data: future.length
          ? {
              status: 'ACTIVE',
              nextDueAt: new Date(Math.min(...future)),
              lastError: missingNote,
            }
          : {
              status: 'COMPLETED',
              nextDueAt: null,
              trackingEndsAt: plan.trackingEndsAt ?? now,
              lastError: missingNote,
            },
      });
      if (!count) await lookAgain();
      else if (!future.length) completed += 1;
    }
    notifyScheduledTaskDueWorkChanged('mutual_promotion.lifecycle');
    return {
      considered: plans.length,
      processed: plans.length,
      completed,
      retried,
    };
  }

  private async missingPostsNote(workspaceId: string, missing: StoredPlacement[]) {
    if (!missing.length) return null;
    const channels = await this.prisma.telegramChannel.findMany({
      where: {
        workspaceId,
        id: { in: missing.map((placement) => placement.telegramChannelId) },
      },
      select: { id: true, title: true },
    });
    const posts = missing.map(({ managedPostId, telegramChannelId }) => {
      const channel = channels.find((item) => item.id === telegramChannelId);
      return `${managedPostId} in «${channel?.title ?? telegramChannelId}»`;
    });
    return `Post record not found, so it was not deleted automatically: ${posts.join(', ')}. Check the channel and delete the post there if it is still published.`;
  }
}

/**
 * When to look again for a publication that is not confirmed yet: not before
 * its slot or retry, and never at once, or the lifecycle would spin until then.
 */
function nextPublicationConfirmationAt(
  managedPosts: Array<{
    status: string;
    scheduledAt: Date | null;
    deliveryNextAttemptAt: Date | null;
    telegramIdLastCheckedAt: Date | null;
  }>,
  now: Date,
) {
  const times = managedPosts
    .filter(
      (post) =>
        ['SCHEDULED', 'PUBLISHING'].includes(post.status) ||
        (post.status === 'FAILED' && post.deliveryNextAttemptAt),
    )
    .map((post) => {
      const checkedAt = post.telegramIdLastCheckedAt?.getTime() ?? 0;
      const next = Math.max(
        checkedAt + MANAGED_POST_IDENTITY_RETRY_MS,
        post.scheduledAt?.getTime() ?? 0,
        post.deliveryNextAttemptAt?.getTime() ?? 0,
      );
      return next > now.getTime()
        ? next
        : now.getTime() + MANAGED_POST_IDENTITY_RETRY_MS;
    });
  return times.length ? new Date(Math.min(...times)) : null;
}

function earliestDate(...dates: Array<Date | null>) {
  const values = dates.filter((value): value is Date => value instanceof Date);
  return values.length
    ? new Date(Math.min(...values.map((value) => value.getTime())))
    : null;
}
