import type { Prisma } from '@prisma/client';
import {
  persistLifecycleDeletion,
  releaseConfirmedLifecycleDeletions,
  type LifecycleDeletionTarget,
} from './cross-promotion-lifecycle-deletion-fence';
import { forwardRef, Inject, Injectable } from '@nestjs/common';
import type {
  CrossPromotionChannelPlacementInput,
  CrossPromotionPlacementPost,
} from '@telegram-system/shared';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { PrismaService } from '../../../prisma/prisma.service';
import { MANAGED_POST_IDENTITY_RETRY_MS } from '../../operations/scheduled-tasks/due-work-predicates';
import { TelegramManagedPostRemoteDeletionService } from '../../telegram/telegram-channels/telegram-managed-post-remote-deletion.service';
import { CrossPromotionPlanBotNotificationService } from './cross-promotion-plan-bot-notification.service';

type Placement = {
  telegramChannelId: string;
  managedPostId: string;
  publicationId?: string | null;
};
type ConfiguredPlacement = CrossPromotionChannelPlacementInput & {
  publicationId?: string;
};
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
            status: { in: ['SCHEDULED', 'ACTIVE'] },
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
        status: { in: ['SCHEDULED', 'ACTIVE'] },
        nextDueAt: { lte: now },
      },
      orderBy: [{ nextDueAt: 'asc' }, { id: 'asc' }],
      take: Math.max(1, Math.min(limit, 100)),
    });
    let completed = 0;
    let retried = 0;
    for (const plan of plans) {
      let observedRevision = plan.updatedAt;
      const writeState = async (
        data: Prisma.CrossPromotionPlanUpdateManyMutationInput,
        extra: Prisma.CrossPromotionPlanWhereInput = {},
      ) => {
        const revision = new Date(Math.max(Date.now(), +observedRevision + 1));
        const changed = await this.prisma.crossPromotionPlan.updateMany({
          where: {
            id: plan.id,
            workspaceId: plan.workspaceId,
            status: plan.status,
            updatedAt: observedRevision,
            ...extra,
          },
          data: { ...data, updatedAt: revision },
        });
        if (changed.count === 1) observedRevision = revision;
        return changed.count === 1;
      };
      const post = json<CrossPromotionPlacementPost>(plan.publicationPost, {
        title: '',
        text: '',
        imageUrls: [],
        buttonRows: [],
      });
      const stored = json<Placement[]>(plan.placementPostIds, []);
      const configured: ConfiguredPlacement[] = post.publisherPublications
        ?.length
        ? post.publisherPublications.flatMap((publication) =>
            publication.placements.map((placement) => ({
              ...placement,
              publicationId: publication.id,
            })),
          )
        : (post.publisherPlacements ?? []);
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
              telegramMessageUrls: true,
              scheduledAt: true,
              telegramMessageIds: true,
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
        const claimed = await writeState(
          { botPublicationConfirmedAt: now },
          { botPublicationConfirmedAt: null },
        );
        if (!claimed) continue;
        if (claimed) {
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
      const isActive = hasPublishedPost || hasPartnerPublicationStarted;
      const dueCandidates = stored.flatMap((placement) => {
        const config = configured.find(
          (item) =>
            item.telegramChannelId === placement.telegramChannelId &&
            (!placement.publicationId ||
              item.publicationId === placement.publicationId),
        );
        const managed = managedPosts.find(
          (item) => item.id === placement.managedPostId,
        );
        if (!config?.deleteAt || Date.parse(config.deleteAt) > +now) return [];
        return [{ placement, config, managed }];
      });
      const dueTargets: LifecycleDeletionTarget[] = dueCandidates.flatMap(
        ({ placement, config, managed }) => {
          if (
            !managed ||
            managed.status !== 'PUBLISHED' ||
            !['PUBLISHED', 'AUTO_DELETED'].includes(
              managed.telegramRemoteStatus,
            ) ||
            (managed.scheduledAt &&
              +managed.scheduledAt !== Date.parse(config.scheduledAt)) ||
            (managed.telegramRemoteStatus === 'PUBLISHED' &&
              (!managed.publishedAt || !managed.telegramMessageIds.length))
          )
            return [];
          return [
            {
              postId: placement.managedPostId,
              channelId: placement.telegramChannelId,
              publicationId: placement.publicationId ?? null,
              scheduledAt: config.scheduledAt,
              deleteAt: config.deleteAt!,
              publishedAt: managed.publishedAt?.toISOString() ?? null,
              messageIds: managed.telegramMessageIds,
            },
          ];
        },
      );
      const dueIds = dueTargets.map((target) => target.postId);
      const pendingDeletion = dueCandidates.length > dueTargets.length;
      if (!dueIds.length) {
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
        const pendingPublicationConfirmationAt =
          !allPublished && !plan.botPublicationConfirmedAt
            ? nextPublicationConfirmationAt(managedPosts, now)
            : null;
        const lifecycleDueAt = isActive
          ? futureDeletion.length
            ? new Date(Math.min(...futureDeletion))
            : null
          : new Date(Math.min(...futurePublication, now.getTime() + 60_000));
        await writeState({
          status: isActive ? 'ACTIVE' : 'SCHEDULED',
          // Keep an unconfirmed native publication on the due-driven path
          // until Telegram identity reconciliation has observed it. Without
          // this, the next lifecycle wake can be its deletion hours later.
          nextDueAt: earliestDate(
            lifecycleDueAt,
            pendingPublicationConfirmationAt,
            pendingDeletion ? new Date(+now + 60_000) : null,
          ),
          lastError: null,
        });
        continue;
      }
      const deletion = await this.remoteDeletion.deletePublishedManagedPosts({
        workspaceId: plan.workspaceId,
        managedPostIds: dueIds,
        exactNativeSchedules: true,
        beforeRemoteMutation: (tx, ids) =>
          persistLifecycleDeletion(
            this.prisma,
            tx,
            { workspaceId: plan.workspaceId, planId: plan.id },
            dueTargets,
            ids ?? dueIds,
          ),
      });
      await releaseConfirmedLifecycleDeletions(this.prisma, {
        workspaceId: plan.workspaceId,
        planId: plan.id,
      });
      if (deletion.failed) {
        const changed = await writeState({
          status: 'ACTIVE',
          nextDueAt: new Date(now.getTime() + 60_000),
          lastError:
            deletion.results.find((item) => !item.success)?.error ??
            'Telegram deletion failed',
        });
        if (changed) retried += 1;
        continue;
      }
      const future = [...configured, ...partnerPlacements]
        .flatMap((placement) => [
          Date.parse(placement.scheduledAt),
          ...(placement.deleteAt ? [Date.parse(placement.deleteAt)] : []),
        ])
        .filter((timestamp) => Number.isFinite(timestamp) && timestamp > +now);
      const nextDueAt = earliestDate(
        future.length ? new Date(Math.min(...future)) : null,
        pendingDeletion ? new Date(+now + 60_000) : null,
      );
      const changed = await writeState(
        nextDueAt
          ? { status: 'ACTIVE', nextDueAt, lastError: null }
          : {
              status: 'COMPLETED',
              nextDueAt: null,
              trackingEndsAt: plan.trackingEndsAt ?? now,
              lastError: null,
            },
      );
      if (changed && !nextDueAt) completed += 1;
    }
    notifyScheduledTaskDueWorkChanged('mutual_promotion.lifecycle');
    return {
      considered: plans.length,
      processed: plans.length,
      completed,
      retried,
    };
  }
}

function nextPublicationConfirmationAt(
  managedPosts: Array<{
    status: string;
    telegramIdLastCheckedAt: Date | null;
  }>,
  now: Date,
) {
  const scheduled = managedPosts.filter((post) => post.status === 'SCHEDULED');
  if (!scheduled.length) return null;
  return new Date(
    Math.min(
      ...scheduled.map((post) => {
        const next = post.telegramIdLastCheckedAt
          ? +post.telegramIdLastCheckedAt + MANAGED_POST_IDENTITY_RETRY_MS
          : 0;
        return next > +now ? next : +now + MANAGED_POST_IDENTITY_RETRY_MS;
      }),
    ),
  );
}

function earliestDate(...dates: Array<Date | null>) {
  const values = dates.filter((value): value is Date => value instanceof Date);
  return values.length
    ? new Date(Math.min(...values.map((value) => value.getTime())))
    : null;
}
