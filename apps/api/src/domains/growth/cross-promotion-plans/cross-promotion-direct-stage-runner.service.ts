import {
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { notifyScheduledTaskDueWorkChanged } from '../../../common/scheduled-task-wake-notifier';
import { WorkspaceService } from '../../../common/workspace.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { TelegramChannelsService } from '../../telegram/telegram-channels/telegram-channels.service';
import {
  ManagedPostNativeScheduleWindowElapsed,
  ManagedPostScheduleCheckpointConflict,
} from '../../telegram/telegram-channels/telegram-managed-post-schedule-admission';
import { TelegramSystemPostGroupsService } from '../../telegram/telegram-channels/telegram-system-post-groups.service';
import {
  advanceDirectStage,
  assertLiveDirectStage,
  DirectStageClaimLost,
  type DirectStageClaim,
  type DirectStageOutcome,
} from './cross-promotion-direct-stage.store';
import {
  assertDirectDraftPlacement,
  attachDirectDraftPlacement,
  DirectDraftLocked,
  type DirectDraftScope,
  finalizeDirectDraftScheduleInTransaction,
  inspectDirectPlacementSchedule,
  readDirectDraftFingerprint,
} from './cross-promotion-draft-scheduling.store';
import {
  managedPostPayload,
  publisherPublications,
} from './cross-promotion-placement-input';
import type { CreateCrossPromotionPlanDto } from './dto';

const MAX_ATTEMPTS = 3;

@Injectable()
export class CrossPromotionDirectStageRunner {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workspace: WorkspaceService,
    private readonly channels: TelegramChannelsService,
    private readonly groups: TelegramSystemPostGroupsService,
  ) {}

  async run(stage: DirectStageClaim) {
    try {
      const { scope, publication, slot } = await this.placement(stage);
      if (stage.phase === 'DRAFT') {
        if (stage.attempts > MAX_ATTEMPTS) {
          await this.transition(stage, {
            phase: 'FAILED',
            errorCode: 'DRAFT_PREPARATION_FAILED',
          });
          return;
        }
        const group = await this.groups.ensureMutualPromotionGroup(
          stage.actorUserId,
          stage.telegramChannelId,
        );
        await this.channels.createManagedPost(
          stage.actorUserId,
          stage.telegramChannelId,
          managedPostPayload(scope.expected, publication.post, slot),
          {
            groupId: group.id,
            onCreated: async (tx, managedPostId) => {
              const placement = {
                publicationId: stage.publicationId,
                telegramChannelId: stage.telegramChannelId,
                managedPostId,
                postGroupId: group.id,
              };
              await attachDirectDraftPlacement(tx, scope, placement);
              await advanceDirectStage(tx, stage, {
                phase: 'SCHEDULE',
                managedPostId,
                draftFingerprint: await readDirectDraftFingerprint(
                  tx,
                  stage.workspaceId,
                  placement,
                ),
              });
            },
          },
        );
        return;
      }
      if (!stage.managedPostId)
        throw new ConflictException(
          'No managed post is bound to this placement',
        );
      const placement = {
        publicationId: stage.publicationId,
        telegramChannelId: stage.telegramChannelId,
        managedPostId: stage.managedPostId,
      };
      if (await this.acceptSavedSchedule(stage, scope, placement)) return;
      if (stage.attempts > MAX_ATTEMPTS) {
        await this.transition(stage, {
          phase: 'FAILED',
          errorCode: 'SCHEDULE_PREPARATION_FAILED',
        });
        return;
      }

      const checkpoint = async (tx: Prisma.TransactionClient) => {
        try {
          await assertDirectDraftPlacement(tx, scope, placement);
          const draftFingerprint = await readDirectDraftFingerprint(
            tx,
            stage.workspaceId,
            placement,
          );
          if (draftFingerprint !== stage.draftFingerprint)
            throw new ConflictException(
              'The accepted Direct draft content changed.',
            );
          return await assertLiveDirectStage(tx, stage);
        } catch (error) {
          if (
            !(
              error instanceof ConflictException ||
              error instanceof DirectStageClaimLost
            )
          )
            throw error;
          throw new ManagedPostScheduleCheckpointConflict(
            'The Direct placement changed.',
            { cause: error },
          );
        }
      };
      try {
        await this.channels.scheduleManagedPost(
          stage.actorUserId,
          stage.telegramChannelId,
          stage.managedPostId,
          { scheduledAt: stage.bookedAt.toISOString() },
          undefined,
          {
            initialScheduleOnly: true,
            allowOverdueLocal: true,
            beforeLocalPersist: async (tx) => {
              await checkpoint(tx);
            },
            beforeNativeDispatch: async (tx) => {
              const now = await checkpoint(tx);
              if (
                Math.floor(stage.bookedAt.getTime() / 1000) * 1000 <=
                now.getTime()
              )
                throw new ManagedPostNativeScheduleWindowElapsed(true);
            },
            beforeFailurePersist: async (tx) => {
              await checkpoint(tx);
            },
            afterSchedulePersisted: async (tx) => {
              await tx.crossPromotionDirectStage.updateMany({
                where: {
                  id: stage.id,
                  operationId: stage.operationId,
                  bookedAt: stage.bookedAt,
                  managedPostId: stage.managedPostId,
                  phase: { in: ['SCHEDULE', 'VERIFY'] },
                  scheduleAcceptedAt: null,
                },
                data: { scheduleAcceptedAt: new Date() },
              });
            },
          },
        );
      } catch (error) {
        if (await this.acceptSavedSchedule(stage, scope, placement)) return;
        throw error;
      }
      if (!(await this.acceptSavedSchedule(stage, scope, placement))) {
        throw new ConflictException(
          'Managed post schedule proof is unavailable',
        );
      }
    } catch (error) {
      await this.recordFailure(stage, error);
    }
  }

  private async placement(stage: DirectStageClaim) {
    const workspaceId = await this.workspace.resolveWorkspaceIdForUser(
      stage.actorUserId,
    );
    if (workspaceId !== stage.workspaceId)
      throw new NotFoundException('Direct promotion is unavailable');
    const plan = await this.prisma.crossPromotionPlan.findFirst({
      where: {
        id: stage.planId,
        workspaceId,
        createdByUserId: stage.actorUserId,
        kind: 'DIRECT_MUTUAL',
        status: { in: ['DRAFT', 'SCHEDULED', 'ACTIVE', 'COMPLETED'] },
      },
      select: {
        kind: true,
        status: true,
        title: true,
        publisherChannelIds: true,
        partnerChannelIds: true,
        targets: true,
        scheduledAt: true,
        publicationPost: true,
      },
    });
    if (!plan || (stage.phase === 'DRAFT' && plan.status !== 'DRAFT')) {
      throw new NotFoundException('Direct promotion is unavailable');
    }
    const expected: CreateCrossPromotionPlanDto = {
      kind: plan.kind,
      title: plan.title,
      publisherChannelIds: plan.publisherChannelIds,
      partnerChannelIds: plan.partnerChannelIds,
      targets:
        plan.targets as unknown as CreateCrossPromotionPlanDto['targets'],
      publicationPost:
        plan.publicationPost as CreateCrossPromotionPlanDto['publicationPost'],
      scheduledAt: plan.scheduledAt.toISOString(),
    };
    const publication = publisherPublications(expected).find(
      ({ id }) => id === stage.publicationId,
    );
    const slot = publication?.placements.find(
      ({ telegramChannelId }) => telegramChannelId === stage.telegramChannelId,
    );
    if (
      !publication ||
      !slot ||
      Date.parse(slot.scheduledAt) !== stage.bookedAt.getTime()
    ) {
      throw new NotFoundException('Accepted Direct placement is unavailable');
    }
    const scope = { workspaceId, planId: stage.planId, expected };
    return { scope, publication, slot };
  }

  private async acceptSavedSchedule(
    stage: DirectStageClaim,
    scope: DirectDraftScope,
    placement: Parameters<typeof inspectDirectPlacementSchedule>[2],
  ) {
    const result = await this.prisma.$transaction(async (tx) => {
      const { scheduleAcceptedAt } =
        await tx.crossPromotionDirectStage.findUniqueOrThrow({
          where: { id: stage.id, operationId: stage.operationId },
          select: { scheduleAcceptedAt: true },
        });
      const status = await inspectDirectPlacementSchedule(
        tx,
        scope,
        placement,
        stage.bookedAt,
        scheduleAcceptedAt,
      );
      if (status === 'DRAFT') return 'DRAFT';
      if (status === 'VERIFY') {
        await advanceDirectStage(tx, stage, {
          phase: 'VERIFY',
          errorCode: 'SCHEDULE_RECONCILIATION_REQUIRED',
        });
        return 'VERIFY';
      }
      await advanceDirectStage(tx, stage, { phase: 'SCHEDULED' });
      const incomplete = await tx.crossPromotionDirectStage.findFirst({
        where: { operationId: stage.operationId, phase: { not: 'SCHEDULED' } },
        select: { id: true },
      });
      if (!incomplete) {
        const plan = await finalizeDirectDraftScheduleInTransaction(
          tx,
          scope,
          null,
        );
        if (plan.status === 'DRAFT')
          throw new ConflictException('Direct promotion schedule changed');
        return 'PLAN_ACCEPTED';
      }
      return 'SCHEDULED';
    });
    if (result === 'PLAN_ACCEPTED')
      notifyScheduledTaskDueWorkChanged('mutual_promotion.lifecycle');
    return result !== 'DRAFT';
  }

  private async recordFailure(stage: DirectStageClaim, error: unknown) {
    if (
      error instanceof DirectStageClaimLost ||
      (error instanceof Error && error.cause instanceof DirectStageClaimLost)
    )
      return;
    if (
      error instanceof DirectDraftLocked ||
      (error instanceof Error && error.cause instanceof DirectDraftLocked)
    ) {
      await this.transition(stage, {
        phase: stage.phase,
        delayMs: 1_000,
        preserveAttempt: true,
      });
      return;
    }
    if (stage.phase === 'SCHEDULE' && stage.managedPostId) {
      const pending =
        await this.prisma.telegramManagedPostScheduleAdmission.findUnique({
          where: {
            postId: stage.managedPostId,
            workspaceId: stage.workspaceId,
            channelId: stage.telegramChannelId,
          },
          select: { postId: true },
        });
      if (pending) {
        await this.transition(stage, {
          phase: 'VERIFY',
          errorCode: 'SCHEDULE_RECONCILIATION_REQUIRED',
        });
        return;
      }
    }
    if (
      error instanceof ManagedPostNativeScheduleWindowElapsed &&
      error.retryWithLocalSource &&
      stage.attempts < MAX_ATTEMPTS
    ) {
      await this.transition(stage, { phase: 'SCHEDULE' });
      return;
    }
    const status =
      error instanceof HttpException ? error.getStatus() : undefined;
    if (
      stage.attempts < MAX_ATTEMPTS &&
      (status == null || status === 409 || status === 429 || status >= 500)
    ) {
      await this.transition(stage, {
        phase: stage.phase,
        delayMs: 1_000 * 2 ** (stage.attempts - 1),
      });
      return;
    }
    const needsCheck =
      stage.phase === 'SCHEDULE' &&
      (status === 409 ||
        error instanceof ManagedPostNativeScheduleWindowElapsed);
    await this.transition(
      stage,
      needsCheck
        ? { phase: 'VERIFY', errorCode: 'SCHEDULE_RECONCILIATION_REQUIRED' }
        : {
            phase: 'FAILED',
            errorCode:
              stage.phase === 'DRAFT'
                ? 'DRAFT_PREPARATION_FAILED'
                : 'SCHEDULE_PREPARATION_FAILED',
          },
    );
  }

  private async transition(
    stage: DirectStageClaim,
    outcome: DirectStageOutcome,
  ) {
    try {
      await this.prisma.$transaction((tx) =>
        advanceDirectStage(tx, stage, outcome),
      );
    } catch (error) {
      if (!(error instanceof DirectStageClaimLost)) throw error;
    }
  }
}
