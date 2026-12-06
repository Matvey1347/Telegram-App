import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  CrossPromotionDirectStagePhase,
  Prisma,
  TelegramManagedPost,
} from '@prisma/client';
import type {
  CrossPromotionDirectOperation,
  CrossPromotionDirectOperationSummary,
} from '@telegram-system/shared';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  finalizeDirectDraftScheduleInTransaction,
  readAcceptedDirectPlacementIds,
} from './cross-promotion-draft-scheduling.store';
import { publisherPublications } from './cross-promotion-placement-input';
import type { CreateCrossPromotionPlanDto } from './dto';

const operationSelect = { id: true, planId: true, createdAt: true } as const;
const stageSelect = {
  id: true,
  publicationId: true,
  telegramChannelId: true,
  bookedAt: true,
  phase: true,
  errorCode: true,
  managedPostId: true,
  scheduleAcceptedAt: true,
} as const;

type PhaseCounts = Partial<Record<CrossPromotionDirectStagePhase, number>>;

function summarize(
  operation: Prisma.CrossPromotionDirectOperationGetPayload<{
    select: typeof operationSelect;
  }>,
  plan: { title: string } | null,
  counts: PhaseCounts,
): CrossPromotionDirectOperationSummary {
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
  const scheduled = counts.SCHEDULED ?? 0;
  let status: CrossPromotionDirectOperationSummary['status'] = 'SCHEDULED';
  if (!plan) status = 'REMOVED';
  else if (counts.DRAFT || counts.SCHEDULE) status = 'PROCESSING';
  else if (counts.VERIFY) status = 'VERIFY';
  else if (!total || counts.FAILED) status = 'FAILED';
  return {
    id: operation.id,
    planId: operation.planId,
    title: plan?.title ?? null,
    createdAt: operation.createdAt.toISOString(),
    status,
    total,
    scheduled,
  };
}

@Injectable()
export class CrossPromotionDirectOperationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspace: WorkspaceService,
  ) {}

  async history(
    actorUserId: string,
  ): Promise<CrossPromotionDirectOperationSummary[]> {
    const workspaceId =
      await this.workspace.resolveWorkspaceIdForUser(actorUserId);
    const operations = await this.prisma.crossPromotionDirectOperation.findMany(
      {
        where: { workspaceId, actorUserId },
        select: operationSelect,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 20,
      },
    );
    if (!operations.length) return [];
    const [plans, stageCounts] = await Promise.all([
      this.prisma.crossPromotionPlan.findMany({
        where: {
          workspaceId,
          kind: 'DIRECT_MUTUAL',
          id: { in: operations.map(({ planId }) => planId) },
        },
        select: { id: true, title: true },
      }),
      this.prisma.crossPromotionDirectStage.groupBy({
        by: ['operationId', 'phase'],
        where: { operationId: { in: operations.map(({ id }) => id) } },
        _count: true,
      }),
    ]);
    const planById = new Map(plans.map((plan) => [plan.id, plan]));
    const countsById = new Map<string, PhaseCounts>();
    for (const { operationId, phase, _count } of stageCounts) {
      const counts = countsById.get(operationId) ?? {};
      counts[phase] = _count;
      countsById.set(operationId, counts);
    }
    return operations.map((operation) =>
      summarize(
        operation,
        planById.get(operation.planId) ?? null,
        countsById.get(operation.id) ?? {},
      ),
    );
  }

  async detail(
    actorUserId: string,
    id: string,
  ): Promise<CrossPromotionDirectOperation> {
    const workspaceId =
      await this.workspace.resolveWorkspaceIdForUser(actorUserId);
    return this.detailInScope(workspaceId, actorUserId, id);
  }

  async check(
    actorUserId: string,
    id: string,
  ): Promise<CrossPromotionDirectOperation> {
    const workspaceId =
      await this.workspace.resolveWorkspaceIdForUser(actorUserId);
    const finalized = await this.prisma.$transaction(async (tx) => {
      const operation = await this.operation(tx, workspaceId, actorUserId, id);
      const uncertain = operation.stages.filter(
        ({ phase, managedPostId }) => phase === 'VERIFY' && managedPostId,
      );
      if (!uncertain.length) return false;
      const plan = await tx.crossPromotionPlan.findFirst({
        where: {
          workspaceId,
          id: operation.planId,
          kind: 'DIRECT_MUTUAL',
          status: { in: ['DRAFT', 'SCHEDULED', 'ACTIVE', 'COMPLETED'] },
        },
        select: {
          kind: true,
          title: true,
          publisherChannelIds: true,
          partnerChannelIds: true,
          targets: true,
          publicationPost: true,
          scheduledAt: true,
        },
      });
      if (!plan) return false;
      const expected: CreateCrossPromotionPlanDto = {
        ...plan,
        targets:
          plan.targets as unknown as CreateCrossPromotionPlanDto['targets'],
        publicationPost:
          plan.publicationPost as CreateCrossPromotionPlanDto['publicationPost'],
        scheduledAt: plan.scheduledAt.toISOString(),
      };
      const bookedTimes = new Map(
        publisherPublications(expected).flatMap(({ id, placements }) =>
          placements.map(
            ({ telegramChannelId, scheduledAt }) =>
              [
                JSON.stringify([id, telegramChannelId]),
                Date.parse(scheduledAt),
              ] as const,
          ),
        ),
      );
      const bound = uncertain
        .filter(
          (stage) =>
            bookedTimes.get(
              JSON.stringify([stage.publicationId, stage.telegramChannelId]),
            ) === stage.bookedAt.getTime(),
        )
        .map((stage) => ({ ...stage, managedPostId: stage.managedPostId! }));
      if (!bound.length) return false;
      const scope = { workspaceId, planId: operation.planId, expected };
      const proven = await readAcceptedDirectPlacementIds(tx, scope, bound);
      if (!proven.size) return false;
      await tx.crossPromotionDirectStage.updateMany({
        where: {
          operationId: operation.id,
          phase: 'VERIFY',
          id: {
            in: bound
              .filter(({ managedPostId }) => proven.has(managedPostId))
              .map(({ id: stageId }) => stageId),
          },
        },
        data: { phase: 'SCHEDULED', errorCode: null },
      });
      const incomplete = await tx.crossPromotionDirectStage.findFirst({
        where: { operationId: operation.id, phase: { not: 'SCHEDULED' } },
        select: { id: true },
      });
      if (incomplete) return false;
      const finalized = await finalizeDirectDraftScheduleInTransaction(
        tx,
        scope,
        null,
      );
      if (finalized.status === 'DRAFT')
        throw new ConflictException('Direct promotion schedule changed');
      return true;
    });
    if (finalized)
      notifyScheduledTaskDueWorkChanged('mutual_promotion.lifecycle');
    return this.detailInScope(workspaceId, actorUserId, id);
  }

  private async detailInScope(
    workspaceId: string,
    actorUserId: string,
    id: string,
  ): Promise<CrossPromotionDirectOperation> {
    const operation = await this.operation(
      this.prisma,
      workspaceId,
      actorUserId,
      id,
    );
    const managedPostIds = operation.stages.flatMap(({ managedPostId }) =>
      managedPostId ? [managedPostId] : [],
    );
    const publishedQuery: Promise<
      Pick<TelegramManagedPost, 'id' | 'publishedAt' | 'telegramChannelId'>[]
    > = managedPostIds.length
      ? this.prisma.telegramManagedPost.findMany({
          where: {
            workspaceId,
            id: { in: managedPostIds },
            status: 'PUBLISHED',
            telegramRemoteStatus: 'PUBLISHED',
            telegramIdVerificationStatus: 'VERIFIED',
            telegramMessageIds: { isEmpty: false },
            publishedAt: { not: null },
          },
          select: { id: true, publishedAt: true, telegramChannelId: true },
        })
      : Promise.resolve([]);
    const [plan, channels, publishedPosts] = await Promise.all([
      this.prisma.crossPromotionPlan.findFirst({
        where: { workspaceId, id: operation.planId, kind: 'DIRECT_MUTUAL' },
        select: { title: true },
      }),
      this.prisma.telegramChannel.findMany({
        where: {
          workspaceId,
          id: {
            in: [
              ...new Set(
                operation.stages.map(
                  ({ telegramChannelId }) => telegramChannelId,
                ),
              ),
            ],
          },
        },
        select: { id: true, title: true },
      }),
      publishedQuery,
    ]);
    const titleById = new Map(
      channels.map(({ id: channelId, title }) => [channelId, title]),
    );
    const publishedById = new Map(
      publishedPosts.map((post) => [post.id, post] as const),
    );
    const counts: PhaseCounts = {};
    const stages = operation.stages.map(
      ({
        publicationId,
        telegramChannelId,
        bookedAt,
        phase,
        errorCode,
        managedPostId,
      }) => {
        counts[phase] = (counts[phase] ?? 0) + 1;
        const post = managedPostId
          ? publishedById.get(managedPostId)
          : undefined;
        return {
          publicationId,
          telegramChannelId,
          channelTitle: titleById.get(telegramChannelId) ?? null,
          bookedAt: bookedAt.toISOString(),
          phase,
          errorCode,
          publishedAt:
            post?.telegramChannelId === telegramChannelId
              ? (post.publishedAt?.toISOString() ?? null)
              : null,
        };
      },
    );
    return { ...summarize(operation, plan, counts), stages };
  }

  private async operation(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    actorUserId: string,
    id: string,
  ) {
    const operation = await tx.crossPromotionDirectOperation.findFirst({
      where: { id, workspaceId, actorUserId },
      select: {
        ...operationSelect,
        stages: { orderBy: { ordinal: 'asc' }, select: stageSelect },
      },
    });
    if (!operation)
      throw new NotFoundException('Direct promotion operation not found');
    return operation;
  }
}
